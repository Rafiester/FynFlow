import { assertWorkspace } from "@/lib/persistence/workspace";
import { WorkspaceConflict } from "@/services/local/private-file";
import { NextResponse, type NextRequest } from "next/server";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  allowsLocalWorkspace,
  loadLocalWorkspaceDataset,
  updateLocalWorkspace,
  initializeLocalWorkspace,
  protectExcelEntries,
} from "@/services/local/local-workspace-dataset";
import {
  loadSharedWorkspaceDataset,
  sharedRevision,
  saveSharedWorkspaceDataset,
} from "@/services/supabase/workspace-service";
import type { ReportingDataset } from "@/types/domain";

export async function HEAD() {
  const auth = await requireActiveUser();
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (!auth.ok) return new Response(null, { status: auth.status, headers });
  try {
    headers.set("X-Workspace-Revision", await sharedRevision(auth.supabase));
    headers.set("X-Workspace-Account", auth.user.id);
    return new Response(null, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}

export async function GET(request: NextRequest) {
  if (allowsLocalWorkspace(request.headers)) {
    try {
      const dataset = await loadLocalWorkspaceDataset();
      return NextResponse.json(
        { dataset, source: "local_file" },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Failed to load local workspace dataset.",
        },
        { status: 500 }
      );
    }
  }

  const started = performance.now();
  const auth = await requireActiveUser();
  const authenticated = performance.now();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const revision = await sharedRevision(auth.supabase);
    const revisionRead = performance.now();
    const dataset = await loadSharedWorkspaceDataset(auth.supabase);
    const datasetRead = performance.now();
    if (revision !== (await sharedRevision(auth.supabase)))
      return NextResponse.json(
        { error: "The workspace changed during loading. Retry." },
        { status: 409, headers: { "Cache-Control": "private, no-store" } },
      );
    const verified = performance.now();
    const response = NextResponse.json(
      { dataset, revision, accountId: auth.user.id },
      { headers: { "Cache-Control": "private, no-store" } },
    );
    const timings = [
      ["auth", authenticated - started],
      ["revision", revisionRead - authenticated + verified - datasetRead],
      ["workspace", datasetRead - revisionRead],
      ["serialize", performance.now() - verified],
    ] as const;
    response.headers.set(
      "Server-Timing",
      timings.map(([name, duration]) => `${name};dur=${duration.toFixed(1)}`).join(", "),
    );
    return response;
  } catch {
    return NextResponse.json(
      {
        error: "Could not load saved reporting records from the workspace database.",
      },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function PUT(request: NextRequest) {
  const isLocalWorkspace = allowsLocalWorkspace(request.headers);
  const auth = isLocalWorkspace
    ? null
    : await requireActiveUser(["administrator", "project_manager"]);
  if (auth && !auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: {
    dataset?: ReportingDataset;
    expectedWorkspaceUpdatedAt?: string | null;
    expectedAccountId?: string;
  };
  try {
    body = (await request.json()) as {
      dataset?: ReportingDataset;
      expectedWorkspaceUpdatedAt?: string | null;
      expectedAccountId?: string;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    assertWorkspace(body.dataset);
  } catch {
    return NextResponse.json(
      { error: "Valid reporting dataset is required." },
      { status: 400 }
    );
  }

  if (isLocalWorkspace) {
    try {
      if (!Object.hasOwn(body, "expectedWorkspaceUpdatedAt"))
        throw new WorkspaceConflict("A reviewed revision is required.");
      const next = body.dataset;
      const saved = await updateLocalWorkspace(
        body.expectedWorkspaceUpdatedAt ?? null,
        () => next
      );
      return NextResponse.json({
        workspaceUpdatedAt: saved.workspaceUpdatedAt,
      });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Failed to save local workspace dataset.",
        },
        { status: err instanceof WorkspaceConflict ? 409 : 500 }
      );
    }
  }

  if (body.expectedAccountId && body.expectedAccountId !== auth!.user.id) {
    return NextResponse.json({ error: "Your account changed. Reload before editing." }, { status: 403 });
  }
  try {
    const db = auth!.supabase;
    const expected = body.expectedWorkspaceUpdatedAt;
    if (!expected || expected !== (await sharedRevision(db)))
      throw Error("Workspace changed. Reload before editing.");
    const current = await loadSharedWorkspaceDataset(db);
    protectExcelEntries(current, body.dataset);
    const revision = await saveSharedWorkspaceDataset(
      db,
      current,
      body.dataset,
      expected,
      auth!.user
    );
    return NextResponse.json({ revision });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Could not save workspace.",
      },
      { status: 409 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!allowsLocalWorkspace(request.headers))
    return NextResponse.json(
      { error: "Local initialization unavailable." },
      { status: 403 }
    );
  if ((await request.json().catch(() => null))?.initialize !== true)
    return NextResponse.json(
      { error: "Confirm initialization." },
      { status: 400 }
    );
  try {
    await initializeLocalWorkspace();
    return NextResponse.json({ created: true });
  } catch {
    return NextResponse.json(
      { error: "Existing workspace or recovery required." },
      { status: 409 }
    );
  }
}
