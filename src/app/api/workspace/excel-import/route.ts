import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDirectory } from "@/services/local/data-directory";
import {
  allowsLocalWorkspace,
  loadLocalWorkspaceDataset,
  updateLocalWorkspace,
} from "@/services/local/local-workspace-dataset";
import {
  snapshotWorkspace,
  WorkspaceConflict,
} from "@/services/local/private-file";
import { emptyWorkspace } from "@/lib/persistence/workspace";
import { z } from "zod";
import { parseTimeline } from "@/features/excel/parse-timeline";
import { MAX_FILE_BYTES } from "@/features/excel/ooxml-package";
import {
  importOptions,
  planImport,
  validateAliases,
} from "@/features/excel/import-plan";
import { aliasRecords, importDelta } from "@/features/excel/import-delta";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import { loadSharedWorkspaceDataset } from "@/services/supabase/workspace-service";

const fail = (message: string, status = 400) =>
  Response.json({ error: message }, { status });
async function revision() {
  const res = await createSupabaseAdminClient().rpc("timeline_import_revision");
  if (res.error || typeof res.data !== "string")
    throw Error(
      "Cannot read the import revision. Check the workspace migration."
    );
  return res.data as string;
}
async function upload(request: Request) {
  const limit = MAX_FILE_BYTES + 256 * 1024;
  const stream = request.body?.getReader();
  if (!stream || Number(request.headers.get("content-length")) > limit)
    throw Error("Upload exceeds 8 MiB.");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await stream.cancel();
      throw Error("Upload exceeds 8 MiB.");
    }
    chunks.push(new Uint8Array(value));
  }
  return new Response(new Blob(chunks), {
    headers: { "content-type": request.headers.get("content-type") ?? "" },
  }).formData();
}
export async function POST(request: Request) {
  const shared = getSupabaseBoundaryStatus().configured;
  const auth = shared
    ? await requireActiveUser(["administrator", "project_manager"])
    : null;
  if (auth && !auth.ok) return fail(auth.error, auth.status);
  try {
    if (!auth && !allowsLocalWorkspace(request.headers))
      return fail("Local workspace unavailable.", 403);
    const form = await upload(request);
    const file = form.get("file");
    const action = z
      .enum(["review", "snapshot", "confirm"])
      .parse(form.get("action"));
    if (!(file instanceof File) || file.size > MAX_FILE_BYTES || !file.size)
      return fail("Select a nonempty .xlsx workbook under 8 MiB.");
    const book = await parseTimeline(
      Buffer.from(await file.arrayBuffer()),
      file.name
    );
    const initialRevision = auth ? await revision() : null;
    const base = auth
      ? await loadSharedWorkspaceDataset(auth.supabase)
      : ((await loadLocalWorkspaceDataset()) ?? emptyWorkspace());
    const token = auth ? await revision() : (base.workspaceUpdatedAt ?? "");
    if (action === "review") {
      if (auth && token !== initialRevision)
        return fail("Workspace changed during preview. Retry.", 409);
      return Response.json({ book, base, revision: token });
    }
    if (token !== form.get("revision") || (auth && token !== initialRevision))
      return fail("Workspace changed. Review again.", 409);
    if (book.fingerprint !== form.get("fingerprint"))
      return fail("Workbook changed after review.", 409);
    const options = importOptions.parse(
      JSON.parse(String(form.get("options")))
    );
    const plan = planImport(
      base,
      book,
      options,
      auth?.user.role ?? "administrator",
      auth?.user.id ?? "Local editor"
    );
    if (plan.issues.length) return fail(plan.issues.join("\n"), 409);
    if (action === "confirm" && plan.replacesSavedData && form.get("replaceConfirmed") !== "yes")
      return fail("Confirm replacement of the reviewed Excel source data.");
    if (action === "snapshot") {
      await snapshotWorkspace(base, "reviewed-replacement");
      return Response.json({ saved: true });
    }
    if (!auth) {
      const saved = await updateLocalWorkspace(
        token || null,
        () => plan.next,
        "import"
      );
      return Response.json({
        batch: plan.batch,
        skipped: plan.skipped,
        workspaceUpdatedAt: saved.workspaceUpdatedAt,
      });
    }
    await snapshotWorkspace(base, "excel-import");
    const delta = importDelta(base, plan);
    const saved = await createSupabaseAdminClient().rpc(
      delta.remove.length
        ? "apply_timeline_import_with_removals"
        : "apply_timeline_import",
      { actor: auth.user.id, expected: token, delta }
    );
    if (saved.error)
      return fail(
        saved.error.code === "40001"
          ? "Workspace changed. Review again."
          : "Import transaction failed. No changes saved.",
        saved.error.code === "40001" ? 409 : 400
      );
    return Response.json({ batch: plan.batch, skipped: plan.skipped });
  } catch (err) {
    return fail(
      err instanceof Error && !(err instanceof z.ZodError)
        ? err.message.slice(0, 300)
        : "Invalid import request.",
      err instanceof WorkspaceConflict ? 409 : 400
    );
  }
}

// Settings edits use the same uniqueness constraint and snapshot check as imports.
export async function PUT(request: Request) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return fail(auth.error, auth.status);
  try {
    const { projectId, aliases, previous } = z
      .object({
        projectId: z.string(),
        aliases: z.array(z.string()).max(64),
        previous: z.array(z.string()),
      })
      .parse(await request.json());
    const token = await revision();
    const base = await loadSharedWorkspaceDataset(auth.supabase);
    const p = base.projects.find((p) => p.id === projectId);
    if (!p || JSON.stringify(p.aliases ?? []) !== JSON.stringify(previous))
      return fail("Aliases changed. Reload the workspace.", 409);
    const records = aliasRecords(
      validateAliases(base.projects, projectId, aliases)
    );
    const result = await createSupabaseAdminClient().rpc(
      "apply_timeline_import",
      {
        actor: auth.user.id,
        expected: token,
        delta: { aliases: [{ project_id: projectId, aliases: records }] },
      }
    );
    return result.error
      ? fail("Aliases changed or conflict with another project.", 409)
      : Response.json({ saved: true });
  } catch {
    return fail("Invalid or conflicting project aliases.");
  }
}

export async function DELETE(request: Request) {
  if (!allowsLocalWorkspace(request.headers))
    return fail("Local import undo unavailable.", 403);
  try {
    const { revision } = z
      .object({ revision: z.string().datetime() })
      .parse(await request.json());
    const snapshot = JSON.parse(
      await readFile(
        join(
          dataDirectory(),
          "backups",
          "import-" + Date.parse(revision) + ".json"
        ),
        "utf8"
      )
    );
    await updateLocalWorkspace(revision, () => snapshot.dataset, "undo");
    return Response.json({ saved: true });
  } catch {
    return fail("Workspace changed or pre-import snapshot unavailable.", 409);
  }
}
