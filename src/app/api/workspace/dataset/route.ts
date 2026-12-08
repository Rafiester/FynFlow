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

  const auth = await requireActiveUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const revision = await sharedRevision(auth.supabase);
    const dataset = await loadSharedWorkspaceDataset(auth.supabase);
    if (revision !== (await sharedRevision(auth.supabase)))
      throw Error("Workspace changed during loading. Retry.");
    return NextResponse.json({ dataset, revision });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to load shared workspace dataset.",
      },
      { status: 500 }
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
    expectedWorkspaceUpdatedAt?: string;
  };
  try {
    body = (await request.json()) as {
      dataset?: ReportingDataset;
      expectedWorkspaceUpdatedAt?: string;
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
