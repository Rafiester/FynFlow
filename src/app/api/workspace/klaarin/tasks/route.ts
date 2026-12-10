import { NextRequest, NextResponse } from "next/server";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import { klaarinErrorMessage, type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import { directoryFilters, taskAction } from "@/features/klaarin/task-model";
import { KlaarinFailure } from "@/services/klaarin/oauth";
import { approveTaskProject, readTaskDirectory, syncTaskProject } from "@/services/klaarin/task-directory";

export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failureCode = (error: unknown): KlaarinErrorCode => error instanceof KlaarinFailure ? error.code : "task_storage";
const failure = (code: KlaarinErrorCode, status = 503) =>
  NextResponse.json({ error: klaarinErrorMessage[code] }, { status, headers });

export async function GET(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  const filters = directoryFilters.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!filters.success) return NextResponse.json({ error: "Check the task directory filters." }, { status: 400, headers });
  try {
    return NextResponse.json(await readTaskDirectory(filters.data), { headers });
  } catch (error) {
    return failure(failureCode(error));
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  try {
    if (request.headers.get("origin") !== getAppOrigin(request)) return failure("state", 403);
    const parsed = taskAction.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return NextResponse.json({ error: "Check the selected project and deadline range." }, { status: 400, headers });
    const input = parsed.data;
    if (input.action === "approve") {
      await approveTaskProject(input.projectId, input.externalProjectId, auth.user.id);
      return NextResponse.json({ ok: true }, { headers });
    }

    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: unknown) => {
          if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        };
        try {
          await syncTaskProject(input.projectId, input.scope, auth.user.id, (run) => send({ run }));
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
    return failure(code, code === "task_mapping" || code === "task_mapping_conflict" ? 409 : 503);
  }
}
