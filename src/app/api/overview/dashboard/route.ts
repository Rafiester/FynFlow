import { NextRequest, NextResponse } from "next/server";
import { requireActiveUser } from "@/lib/supabase/server";
import { klaarinErrorMessage, type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import { managementOverviewQuerySchema } from "@/features/overview/dashboard-model";
import { KlaarinFailure } from "@/services/klaarin/oauth";
import { readManagementOverviewDataset } from "@/services/klaarin/overview-selectors";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const auth = await requireActiveUser();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  const parsed = managementOverviewQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({
      error: parsed.error.issues[0]?.message ?? "Check management dashboard filters.",
    }, { status: 400, headers });
  }

  try {
    const overview = await readManagementOverviewDataset(parsed.data);
    return NextResponse.json(overview, { headers });
  } catch (err) {
    const code: KlaarinErrorCode = err instanceof KlaarinFailure ? err.code : "workload_storage";
    return NextResponse.json({ code, error: klaarinErrorMessage[code] }, { status: 503, headers });
  }
}
