import { NextResponse, type NextRequest } from "next/server";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import { migrateLocalDatasetToSupabase } from "@/services/supabase/workspace-service";
import type { ReportingDataset } from "@/types/domain";

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: { dataset?: ReportingDataset };
  try {
    body = (await request.json()) as { dataset?: ReportingDataset };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (
    !body.dataset ||
    !Array.isArray(body.dataset.projects) ||
    !Array.isArray(body.dataset.timelineRows)
  ) {
    return NextResponse.json(
      { error: "Valid local dataset backup JSON is required." },
      { status: 400 }
    );
  }

  try {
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
