import { NextRequest, NextResponse } from "next/server";
import { klaarinErrorMessage, type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import { cronRequestBodySchema } from "@/features/klaarin/schedule-model";
import { KlaarinFailure } from "@/services/klaarin/oauth";
import {
  retryFailedScheduledSync, runScheduledKlaarinSync, SYSTEM_CRON_ACTOR_ID,
  verifyCronAuthorization,
} from "@/services/klaarin/scheduled-sync";

export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  const auth = verifyCronAuthorization(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  const rawBody = await request.json().catch(() => undefined);
  const parsed = cronRequestBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid scheduled sync payload." }, { status: 400, headers });
  }

  try {
    const input = parsed.data;
    const run = input?.trigger === "retry" && input.runId
      ? await retryFailedScheduledSync(input.runId, SYSTEM_CRON_ACTOR_ID)
      : await runScheduledKlaarinSync({ trigger: "cron", actorUserId: SYSTEM_CRON_ACTOR_ID });

    return NextResponse.json({
      id: run.id,
      status: run.status,
      trigger: run.trigger,
      attempt: run.attempt,
      summary: run.summary,
      error: run.error,
    }, { status: run.status === "failed" ? 500 : 200, headers });
  } catch (err) {
    const code: KlaarinErrorCode = err instanceof KlaarinFailure ? err.code : "workload_storage";
    const status = code === "workload_busy" ? 409 : 503;
    return NextResponse.json({ code, error: klaarinErrorMessage[code] }, { status, headers });
  }
}
