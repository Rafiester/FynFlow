import { NextRequest, NextResponse } from "next/server";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import { klaarinErrorMessage, type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import { scheduleActionSchema } from "@/features/klaarin/schedule-model";
import { KlaarinFailure } from "@/services/klaarin/oauth";
import {
  readKlaarinAutomationOverview, retryFailedScheduledSync, runScheduledKlaarinSync,
  updateDailyAutoSyncSetting,
} from "@/services/klaarin/scheduled-sync";

export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failureCode = (error: unknown): KlaarinErrorCode =>
  error instanceof KlaarinFailure ? error.code : "workload_storage";

export async function GET() {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  try {
    return NextResponse.json(await readKlaarinAutomationOverview(), { headers });
  } catch (err) {
    const code = failureCode(err);
    return NextResponse.json({ code, error: klaarinErrorMessage[code] }, { status: 503, headers });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  try {
    if (request.headers.get("origin") !== getAppOrigin(request)) {
      return NextResponse.json({ code: "state", error: klaarinErrorMessage.state }, { status: 403, headers });
    }
    const parsed = scheduleActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Provide a valid schedule monitoring action." }, { status: 400, headers });
    }

    const input = parsed.data;
    if (input.action === "toggle_auto_sync") {
      const enabled = await updateDailyAutoSyncSetting(input.enabled);
      return NextResponse.json({ dailyAutoSyncEnabled: enabled }, { headers });
    }

    const run = input.action === "retry"
      ? await retryFailedScheduledSync(input.runId, auth.user.id)
      : await runScheduledKlaarinSync({ trigger: "manual", actorUserId: auth.user.id });

    return NextResponse.json({ run }, { headers });
  } catch (err) {
    const code = failureCode(err);
    return NextResponse.json(
      { code, error: klaarinErrorMessage[code] },
      { status: code === "workload_busy" ? 409 : 503, headers },
    );
  }
}
