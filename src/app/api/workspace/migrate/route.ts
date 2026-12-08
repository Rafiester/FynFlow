import { assertWorkspace } from "@/lib/persistence/workspace";
import { snapshotWorkspace } from "@/services/local/private-file";
import { NextResponse, type NextRequest } from "next/server";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import {
  loadSharedWorkspaceDataset,
  migrateLocalDatasetToSupabase,
} from "@/services/supabase/workspace-service";
import type { ReportingDataset } from "@/types/domain";

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: { dataset?: ReportingDataset; confirmed?: boolean };
  try {
    body = (await request.json()) as { dataset?: ReportingDataset };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    if (body.confirmed !== true) throw Error();
    assertWorkspace(body.dataset);
  } catch {
    return NextResponse.json(
      { error: "Valid local dataset backup JSON is required." },
      { status: 400 }
    );
  }

  try {
    await snapshotWorkspace(body.dataset, "migration-source");
    await snapshotWorkspace(
      await loadSharedWorkspaceDataset(auth.supabase),
      "migration-target"
    );
    const admin = createSupabaseAdminClient();
    const result = await migrateLocalDatasetToSupabase({
      admin,
      dataset: body.dataset,
      user: auth.user,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to migrate workspace data.",
      },
      { status: 500 }
    );
  }
}
