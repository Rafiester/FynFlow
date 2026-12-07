import { NextResponse, type NextRequest } from "next/server";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  loadSharedWorkspaceDataset,
  saveSharedWorkspaceDataset,
} from "@/services/supabase/workspace-service";
import type { ReportingDataset } from "@/types/domain";

export async function GET() {
  const auth = await requireActiveUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const dataset = await loadSharedWorkspaceDataset(auth.supabase);
    return NextResponse.json({ dataset });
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
  const auth = await requireActiveUser(["administrator", "project_manager"]);
  if (!auth.ok) {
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

  if (!body.dataset || !Array.isArray(body.dataset.projects)) {
    return NextResponse.json(
      { error: "Valid reporting dataset is required." },
      { status: 400 }
    );
  }

  const result = await saveSharedWorkspaceDataset({
    supabase: auth.supabase,
    dataset: body.dataset,
    user: auth.user,
    expectedWorkspaceUpdatedAt: body.expectedWorkspaceUpdatedAt,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json({
    workspaceUpdatedAt: result.workspaceUpdatedAt,
  });
}
