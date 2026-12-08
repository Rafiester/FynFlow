import { draftSchema, type ReportDraft, type ReportRow } from "./model";

const endpoint = (period: string) =>
  `/api/workspace/push-notification-report?period=${period}`;
const localKey = (period: string) =>
  `pm-cortex:push-notifications:v1:${period}`;

type LoadedDraft = ReportDraft & { result?: SaveResult };

export function loadLocalReport(period: string): LoadedDraft {
  const raw = localStorage.getItem(localKey(period));
  return raw
    ? draftSchema.parse(JSON.parse(raw))
    : { rows: [], revision: null };
}

export function saveLocalReport(period: string, rows: ReportRow[]) {
  localStorage.setItem(
    localKey(period),
    JSON.stringify({ rows, revision: null }),
  );
}

type SaveResult = {
  revision: string | null;
  error?: string;
  conflict?: boolean;
};
type PendingDraft = {
  rows: ReportRow[];
  revision: string | null;
  request?: { rows: ReportRow[]; nextRevision: string };
  saving?: Promise<SaveResult>;
  result?: SaveResult;
};

const pending = new Map<string, PendingDraft>();

function warnUnsaved(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

export async function loadSharedReport(
  key: string,
  period: string,
): Promise<LoadedDraft> {
  const queued = pending.get(key);
  if (queued) {
    const result = await (queued.saving ?? queued.result);
    return { rows: queued.rows, revision: queued.revision, result };
  }
  const response = await fetch(endpoint(period), { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the shared report.");
  return draftSchema.parse(await response.json());
}

export function discardPendingReport(key: string) {
  pending.delete(key);
  if (!pending.size) window.removeEventListener("beforeunload", warnUnsaved);
}

export function saveSharedReport(
  key: string,
  period: string,
  rows: ReportRow[],
  revision: string | null,
) {
  let draft = pending.get(key);
  if (!draft) {
    draft = { rows, revision };
    pending.set(key, draft);
    window.addEventListener("beforeunload", warnUnsaved);
  }
  draft.rows = rows;
  if (draft.result?.conflict) return Promise.resolve(draft.result);
  draft.saving ??= flush(key, period, draft);
  return draft.saving;
}

async function flush(
  key: string,
  period: string,
  draft: PendingDraft,
): Promise<SaveResult> {
  try {
    for (;;) {
      const request = (draft.request ??= {
        rows: draft.rows,
        nextRevision: crypto.randomUUID(),
      });
      const response = await fetch(endpoint(period), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...request, revision: draft.revision }),
      });
      if (response.status === 409) {
        const result = {
          revision: draft.revision,
          error:
            "Another session saved this period. Copy any edits you need before loading the latest report.",
          conflict: true,
        };
        draft.result = result;
        return result;
      }
      if (!response.ok) throw new Error("Shared report save failed.");
      draft.revision = request.nextRevision;
      draft.request = undefined;
      if (draft.rows === request.rows) break;
    }
    discardPendingReport(key);
    return { revision: draft.revision };
  } catch {
    const result = {
      revision: draft.revision,
      error: "Could not save the shared report. Your edits are still open.",
    };
    draft.result = result;
    return result;
  } finally {
    draft.saving = undefined;
  }
}
