import { NextRequest, NextResponse } from "next/server";
import { requireActiveUser } from "@/lib/supabase/server";
import { klaarinErrorMessage, type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import { workloadDashboardQuerySchema } from "@/features/klaarin/workload-dashboard-model";
import { KlaarinFailure } from "@/services/klaarin/oauth";
import { readKlaarinWorkloadDashboard } from "@/services/klaarin/workload-selectors";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const auth = await requireActiveUser();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  const parsed = workloadDashboardQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({
      error: parsed.error.issues[0]?.message ?? "Check the reporting period and filters.",
    }, { status: 400, headers });
  }

  try {
    const dashboard = await readKlaarinWorkloadDashboard(parsed.data);
    return NextResponse.json(dashboard, { headers });
  } catch (error) {
    const code: KlaarinErrorCode = error instanceof KlaarinFailure ? error.code : "workload_storage";
    return NextResponse.json({ code, error: klaarinErrorMessage[code] }, { status: 503, headers });
  }
}
