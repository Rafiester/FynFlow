import { NextRequest, NextResponse } from "next/server";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import { klaarinErrorMessage, type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import { workloadActionSchema, workloadPeriodFiltersSchema } from "@/features/klaarin/workload-model";
import { getKlaarinConfiguration } from "@/services/klaarin/connection";
import { KlaarinFailure } from "@/services/klaarin/oauth";
import {
  readKlaarinWorkloadOverview, saveSelectedTeams, syncKlaarinCalendar,
  syncKlaarinTeamDirectory, syncKlaarinTimeLogs, syncKlaarinWorkload,
} from "@/services/klaarin/team-workload";

export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failureCode = (error: unknown): KlaarinErrorCode =>
  error instanceof KlaarinFailure ? error.code : "workload_storage";
const failure = (code: KlaarinErrorCode, status = 503) =>
  NextResponse.json({ code, error: klaarinErrorMessage[code] }, { status, headers });

export async function GET(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  const filters = workloadPeriodFiltersSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!filters.success) {
    return NextResponse.json({ error: filters.error.issues[0]?.message ?? "Check reporting dates." }, { status: 400, headers });
  }
  try {
    return NextResponse.json(await readKlaarinWorkloadOverview(filters.data), { headers });
  } catch (error) {
    return failure(failureCode(error));
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  try {
    if (request.headers.get("origin") !== getAppOrigin(request)) return failure("state", 403);
    const parsed = workloadActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({
        error: parsed.error.issues[0]?.message ?? "Provide a valid team or workload action.",
      }, { status: 400, headers });
    }

    const input = parsed.data;
    if (input.action === "select_teams") {
      await saveSelectedTeams(input.teamIds);
      return NextResponse.json({ ok: true }, { headers });
    }

    const configuration = getKlaarinConfiguration();

    if (input.action === "sync_teams") {
      const run = await syncKlaarinTeamDirectory(auth.user.id, configuration);
      return NextResponse.json({ run }, { headers });
    }

    if (input.action === "sync_workload") {
      const run = await syncKlaarinWorkload(input, auth.user.id, configuration);
      return NextResponse.json({ run }, { headers });
    }

    if (input.action === "sync_calendar") {
      const run = await syncKlaarinCalendar(input, auth.user.id, configuration);
      return NextResponse.json({ run }, { headers });
    }

    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: unknown) => {
          if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        };
        try {
          const finalRun = await syncKlaarinTimeLogs(input, auth.user.id, configuration, (run) => send({ run }));
          send({ run: finalRun });
        } catch (error) {
          send({ error: klaarinErrorMessage[failureCode(error)] });
        } finally {
          if (!cancelled) controller.close();
        }
      },
      cancel() { cancelled = true; },
    });
    return new Response(stream, { headers: { ...headers, "Content-Type": "application/x-ndjson" } });
  } catch (error) {
    const code = failureCode(error);
    return failure(code, code === "workload_busy" ? 409 : 503);
  }
}
