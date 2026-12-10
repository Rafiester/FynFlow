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
import { usesSupabaseImportSnapshots } from "@/lib/persistence/snapshot-backend";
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
import { getSupabaseSecretKey } from "@/lib/supabase/secret";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import {
  ExcelSnapshotError,
  excelImportOperationId,
  saveExcelImportSnapshot,
} from "@/services/supabase/excel-import-snapshot";
import {
  loadSharedWorkspaceDataset,
  sharedRevision,
} from "@/services/supabase/workspace-service";

const fail = (message: string, status = 400) =>
  Response.json({ error: message }, { status });
async function revision(admin = createSupabaseAdminClient()) {
  const res = await admin.rpc("timeline_import_revision");
  if (res.status === 401 || res.status === 403)
    throw Error("The server cannot read the import revision. Verify SUPABASE_SECRET_KEY belongs to the configured Supabase project and has server access.");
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
  if (!shared && process.env.NODE_ENV === "production") {
    return fail(
      "Configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY on the production deployment.",
      503,
    );
  }
  const auth = shared
    ? await requireActiveUser(["administrator"])
    : null;
  if (auth && !auth.ok) return fail(auth.error, auth.status);
  try {
    if (auth && !getSupabaseSecretKey()) {
      return fail(
        "Configure the server-only SUPABASE_SECRET_KEY on the production deployment.",
        503,
      );
    }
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
    const admin = auth ? createSupabaseAdminClient() : null;
    const remoteSnapshots = admin && usesSupabaseImportSnapshots();
    const [initialRevision, snapshotRevision] = await Promise.all([
      admin ? revision(admin) : null,
      remoteSnapshots ? sharedRevision(admin) : null,
    ]);
    const base = auth
      ? await loadSharedWorkspaceDataset(auth.supabase)
      : ((await loadLocalWorkspaceDataset()) ?? emptyWorkspace());
    const [token, checkedSnapshotRevision] = await Promise.all([
      admin ? revision(admin) : (base.workspaceUpdatedAt ?? ""),
      remoteSnapshots ? sharedRevision(admin) : null,
    ]);
    const changed =
      auth &&
      (token !== initialRevision || checkedSnapshotRevision !== snapshotRevision);
    if (action === "review") {
      if (changed)
        return fail("Workspace changed during preview. Retry.", 409);
      return Response.json(
        { book, base, revision: token },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (token !== form.get("revision") || changed)
      return fail("Workspace changed. Review again.", 409);
    if (book.fingerprint !== form.get("fingerprint"))
      return fail("Workbook changed after review.", 409);
    const options = importOptions.parse(
      JSON.parse(String(form.get("options")))
    );
    const snapshotId =
      auth && snapshotRevision
        ? excelImportOperationId(auth.user.id, snapshotRevision, token, book.fingerprint, options)
        : undefined;
    const plan = planImport(
      base,
      book,
      options,
      auth?.user.role ?? "administrator",
      auth?.user.id ?? "Local editor",
      snapshotId,
    );
    if (plan.issues.length) return fail(plan.issues.join("\n"), 409);
    if (
      action === "confirm" &&
      plan.replacesSavedData &&
      form.get("replaceConfirmed") !== "yes"
    )
      return fail("Confirm replacement of the reviewed Excel source data.");
    if (!auth || !admin) {
      if (action === "snapshot") {
        await snapshotWorkspace(base, "reviewed-replacement");
        return Response.json({ saved: true });
      }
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
    if (snapshotId && snapshotRevision) {
      const existingProjects = new Set(base.projects.map((project) => project.id));
      try {
        await saveExcelImportSnapshot(admin, base, {
          operationId: snapshotId,
          workspaceRevision: snapshotRevision,
          importRevision: token,
          mode: options.replace ? "replace" : "merge",
          scope: {
            projects: plan.scope.projectIds.map((id, index) => ({
              id: existingProjects.has(id) ? id : null,
              name: plan.projectNames[index]!,
            })),
            periods: plan.scope.periods,
          },
        });
      } catch (error) {
        if (error instanceof ExcelSnapshotError) {
          console.warn("Excel pre-import snapshot failed", {
            stage: error.stage,
            reason: error.reason,
            storageStatus: error.storageStatus,
            storageCode: error.storageCode,
          });
          return fail(error.message, 503);
        }
        console.warn("Excel pre-import snapshot failed", { stage: "unknown" });
        return fail(
          "The pre-import snapshot failed unexpectedly. Check the server runtime logs before retrying.",
          503,
        );
      }
      if (await sharedRevision(admin) !== snapshotRevision)
        return fail("Workspace changed while saving the snapshot. Review again.", 409);
    } else {
      await snapshotWorkspace(
        base,
        action === "snapshot" ? "reviewed-replacement" : "excel-import",
      );
    }
    if (action === "snapshot") return Response.json({ saved: true });

    const delta = importDelta(base, plan);
    const saved = await admin.rpc(
      delta.remove.length
        ? "apply_timeline_import_with_removals"
        : "apply_timeline_import",
      { actor: auth.user.id, expected: token, delta }
    );
    if (saved.error?.code === "40001")
      return fail("Workspace changed. Review again.", 409);
    // The audit row is inserted in the same transaction as the timeline changes.
    const verified = await admin
      .from("import_batches")
      .select("id,imported_at,details")
      .eq("id", plan.batch.id)
      .eq("imported_by", auth.user.id)
      .maybeSingle();
    if (
      verified.error ||
      verified.data?.id !== plan.batch.id ||
      verified.data.details?.fingerprint !== book.fingerprint
    )
      return fail(
        `Could not verify import batch ${plan.batch.id}. Check Import History before retrying.`,
        503,
      );
    return Response.json({
      batch: { ...plan.batch, importedAt: verified.data.imported_at },
      skipped: plan.skipped,
      snapshotId,
    });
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
