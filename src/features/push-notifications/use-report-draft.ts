import { useEffect, useRef, useState } from "react";
import type { ReportRow } from "./model";
import {
  discardPendingReport,
  loadSharedReport,
  saveSharedReport,
} from "./report-repository";

type Status = {
  phase: "loading" | "load-error" | "ready" | "saving" | "saved" | "save-error";
  error?: string;
  conflict?: boolean;
};

export function useReportDraft(
  period: string,
  userId: string,
) {
  const key = `${userId}:${period}`;
  const revision = useRef<string | null>(null);
  const latestSave = useRef<Promise<unknown> | null>(null);
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [status, setStatus] = useState<Status>({ phase: "loading" });
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const draft = await loadSharedReport(key, period);
        if (!active) return;
        revision.current = draft.revision;
        setRows(draft.rows);
        const { result } = draft;
        setStatus(
          result?.error
            ? { ...result, phase: "save-error" }
            : { phase: "ready" }
        );
      } catch {
        if (active)
          setStatus({
            phase: "load-error",
            error: "Could not load this report.",
          });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [key, period, loadAttempt]);

  function write(next: ReportRow[]) {
    setRows(next);
    const save = saveSharedReport(key, period, next, revision.current);
    latestSave.current = save;
    setStatus({ phase: "saving" });
    void save.then((result) => {
      if (latestSave.current !== save) return;
      revision.current = result.revision;
      setStatus(
        result.error ? { ...result, phase: "save-error" } : { phase: "saved" },
      );
    });
  }

  function reload() {
    latestSave.current = null;
    discardPendingReport(key);
    setStatus({ phase: "loading" });
    setLoadAttempt((attempt) => attempt + 1);
  }

  return { rows, status, write, reload };
}
