import type {
  MailjetSyncEvent,
  MailjetSyncProgress,
} from "@/features/mailjet/model";
import { MailjetError, publicMailjetSyncError } from "./errors";

type Listener = (event: MailjetSyncEvent) => void;
type Run = { latest: MailjetSyncEvent; listeners: Set<Listener> };
const runtime = globalThis as typeof globalThis & {
  pmCortexMailjetStreams?: Map<string, Run>;
};
const runs = () => (runtime.pmCortexMailjetStreams ??= new Map());

export function startMailjetSync(
  scope: string,
  sync: (report: (progress: MailjetSyncProgress) => void) => Promise<number>,
) {
  if (runs().has(scope))
    throw new MailjetError("Mailjet synchronization is already running.", 409);
  const startedAt = new Date().toISOString();
  const run: Run = {
    latest: { type: "progress", progress: { stage: "connecting" }, startedAt },
    listeners: new Set(),
  };
  runs().set(scope, run);
  const emit: Listener = (event) => {
    run.latest = event;
    for (const listener of run.listeners) listener(event);
  };
  const completion = Promise.resolve()
    .then(() =>
      sync((progress) => emit({ type: "progress", progress, startedAt })),
    )
    .then(
      (count) => {
        emit({ type: "complete", count });
        return count;
      },
      (error: unknown) => {
        emit({ type: "failure", message: publicMailjetSyncError(error) });
        throw error;
      },
    )
    .finally(() => runs().delete(scope));
  return { run, completion };
}

export function mailjetSyncResponse(
  scope: string,
  current = runs().get(scope),
): Response {
  if (!current)
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  const encoder = new TextEncoder();
  let remove = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // SSE comments keep idle proxies from closing a quiet interval between API pages.
      const heartbeat = setInterval(() => {
        controller.enqueue(encoder.encode(": keep-alive\n\n"));
      }, 15_000);
      const listener: Listener = (event) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        );
        if (event.type !== "progress") {
          remove();
          controller.close();
        }
      };
      remove = () => {
        clearInterval(heartbeat);
        current.listeners.delete(listener);
      };
      current.listeners.add(listener);
      listener(current.latest);
    },
    cancel() {
      remove();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
