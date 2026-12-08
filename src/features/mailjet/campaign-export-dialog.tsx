"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { creativeQueryKey, loadCreative } from "./creative-preview";
import type { CreativeResult } from "./creative-model";
import {
  reportBatchFilename,
  sortedCampaignReports,
  type PreparedCampaignReport,
} from "./campaign-report-model";
import type { ExportKind } from "./campaign-report-export";
import type { MailjetStatus, SavedMailjetCampaign } from "./model";

type Mode = ExportKind | "preview" | "batch";
type State = {
  mode: Mode;
  total: number;
  prepared: PreparedCampaignReport[] | null;
  completed: number;
  filename: string;
  preview?: string;
  message?: string;
};

const labels: Record<ExportKind, string> = {
  report: "Full Report PNG",
  creative: "Email Creative PNG",
  statistics: "Statistics Table PNG",
  pptx: "PowerPoint Slide",
  zip: "PNG Reports (.zip)",
};

export function useCampaignReportExport(scope: string, period: string) {
  const client = useQueryClient();
  const [state, setState] = useState<State | null>(null);
  const [generating, setGenerating] = useState(false);
  const [includeMissing, setIncludeMissing] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);

  const previewUrl = state?.preview;
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  async function start(mode: Mode, selected: SavedMailjetCampaign[]) {
    if (!selected.length || busy.current) return;
    busy.current = true;
    setError("");
    setIncludeMissing(false);
    setState({
      mode,
      total: selected.length,
      completed: 0,
      prepared: null,
      filename: "",
    });
    try {
      const request = await fetch(
        `/api/workspace/mailjet?period=${encodeURIComponent(period)}`,
        { cache: "no-store" },
      );
      if (!request.ok)
        throw new Error("Could not load the latest saved campaign statistics.");
      const { campaigns, status } = (await request.json()) as {
        campaigns: SavedMailjetCampaign[];
        status: MailjetStatus;
      };
      const verify = await fetch("/api/workspace/mailjet", {
        cache: "no-store",
      });
      if (!verify.ok)
        throw new Error("Could not verify the saved statistics snapshot.");
      const latest = (await verify.json()) as { status: MailjetStatus };
      if (
        latest.status.lastSyncAt !== status.lastSyncAt ||
        latest.status.verifiedAt !== status.verifiedAt
      ) {
        throw new Error(
          "Mailjet changed while reading the saved statistics. Close this dialog and retry.",
        );
      }
      const picked = new Set(selected.map(({ id }) => id));
      const snapshot = sortedCampaignReports(
        campaigns.filter(({ id }) => picked.has(id)),
      );
      if (snapshot.length !== picked.size)
        throw new Error(
          "The selected campaigns changed. Close this dialog and select them again.",
        );
      const exporter = await import("./campaign-report-export");
      const prepared =
        mode === "statistics"
          ? snapshot.map((report) => ({ report }))
          : await exporter.prepareReports(
              snapshot,
              async (id) => {
                const key = creativeQueryKey(scope, id);
                const previous = client.getQueryData<CreativeResult>(key);
                return previous?.status === "ready"
                  ? previous
                  : client.fetchQuery({
                      queryKey: key,
                      queryFn: ({ signal }) => loadCreative(id, false, signal),
                      retry: false,
                    });
              },
              (completed) =>
                setState((current) => current && { ...current, completed }),
            );
      const filename =
        mode === "batch" ? reportBatchFilename(period) : snapshot[0]!.filename;
      const preview =
        mode === "preview"
          ? URL.createObjectURL(await exporter.reportPng(prepared[0]!))
          : undefined;
      setState({
        mode,
        total: selected.length,
        completed: prepared.length,
        prepared,
        filename,
        preview,
      });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not prepare the campaign reports.",
      );
    } finally {
      busy.current = false;
    }
  }

  function close() {
    if (busy.current) return;
    setState(null);
    setError("");
  }

  const prepared = state?.prepared;
  const missing = prepared?.filter(({ reason }) => reason) ?? [];
  const long = prepared?.filter(({ creative }) => creative?.fullImage) ?? [];

  async function download(kind: ExportKind | "companions") {
    if (!state || !prepared || busy.current) return;
    const entries =
      state.mode === "batch" && !includeMissing
        ? prepared.filter(({ creative }) => creative)
        : prepared;
    if (!entries.length) return;
    busy.current = true;
    setGenerating(true);
    setError("");
    try {
      const exporter = await import("./campaign-report-export");
      if (kind === "companions")
        await exporter.exportFullCreatives(entries, state.filename);
      else
        await exporter.exportReport(
          kind,
          entries,
          state.filename,
          entries.length < prepared.length ? missing : [],
        );
      setState(
        (current) =>
          current && {
            ...current,
            message:
              kind === "companions"
                ? "Full creatives downloaded."
                : `Downloaded ${entries.length} ${entries.length === 1 ? "campaign" : "campaigns"}.`,
          },
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not export the selected campaign reports.",
      );
    } finally {
      busy.current = false;
      setGenerating(false);
    }
  }

  const dialog = state ? (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className={state.mode === "preview" ? "max-w-6xl" : "max-w-xl"}
      >
        <DialogHeader>
          <DialogTitle>
            {state.mode === "batch"
              ? "Batch Export"
              : state.mode === "preview"
                ? "Report Preview"
                : "Export Report"}
          </DialogTitle>
          <DialogDescription>
            {state.mode === "batch"
              ? `${state.total} selected ${state.total === 1 ? "campaign" : "campaigns"}`
              : (prepared?.[0]?.report.name ?? "Preparing the campaign report")}
          </DialogDescription>
        </DialogHeader>
        {!prepared && !error ? (
          <p role="status" className="text-xs text-muted-foreground">
            Preparing campaign {Math.min(state.total, state.completed + 1)} of{" "}
            {state.total}…
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-error">
            {error}
          </p>
        ) : null}
        {state.preview ? (
          // The preview uses the exact PowerPoint-sized PNG layout.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={state.preview}
            alt="Campaign report preview with email creative and statistics"
            className="aspect-video w-full rounded border border-border bg-white"
          />
        ) : null}
        {prepared ? (
          <div className="space-y-3 text-xs text-muted-foreground">
            {missing.length ? (
              <div className="space-y-2 rounded-md border border-border p-2">
                <p className="font-medium text-foreground">
                  {missing.length}{" "}
                  {missing.length === 1 ? "campaign has" : "campaigns have"}{" "}
                  unavailable creative
                </p>
                <ul className="max-h-32 space-y-1 overflow-auto">
                  {missing.map(({ report, reason }) => (
                    <li key={report.id} className="wrap-anywhere">
                      {report.name} · {reason}
                    </li>
                  ))}
                </ul>
                {state.mode === "batch" ? (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={includeMissing}
                      onChange={(event) =>
                        setIncludeMissing(event.target.checked)
                      }
                    />
                    Include these campaigns as statistics-only reports
                  </label>
                ) : null}
              </div>
            ) : null}
            {long.length ? (
              <p>
                {long.length} long{" "}
                {long.length === 1 ? "creative has" : "creatives have"} a
                full-size companion PNG.
                {state.mode === "batch"
                  ? " PNG Reports includes the companion images."
                  : null}
              </p>
            ) : null}
            {state.mode === "batch" ? (
              <details>
                <summary className="cursor-pointer">
                  Statistics retrieval timestamps
                </summary>
                <ul className="mt-1 max-h-32 space-y-1 overflow-auto">
                  {prepared.map(({ report }) => (
                    <li key={report.id} className="wrap-anywhere">
                      {report.name} · {report.statsRetrievedAt}
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <p>Statistics retrieved {prepared[0]?.report.statsRetrievedAt}</p>
            )}
            {state.message || generating ? (
              <p role="status">
                {generating ? "Generating download…" : state.message}
              </p>
            ) : null}
          </div>
        ) : null}
        <DialogFooter className="flex-wrap">
          {prepared && state.mode === "batch" ? (
            <>
              {long.length ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={generating}
                  onClick={() => void download("companions")}
                >
                  Download Full Creatives ZIP
                </Button>
              ) : null}
              <Button
                variant="outline"
                disabled={
                  generating ||
                  (!includeMissing && missing.length === prepared.length)
                }
                onClick={() => void download("zip")}
              >
                PNG Reports (.zip)
              </Button>
              <Button
                disabled={
                  generating ||
                  (!includeMissing && missing.length === prepared.length)
                }
                onClick={() => void download("pptx")}
              >
                PowerPoint (.pptx)
              </Button>
            </>
          ) : prepared ? (
            <>
              {long.length && state.mode !== "creative" ? (
                <Button
                  variant="ghost"
                  disabled={generating}
                  onClick={() => void download("creative")}
                >
                  Download Full Creative
                </Button>
              ) : null}
              <Button
                disabled={
                  generating ||
                  (state.mode === "creative" && !prepared[0]?.creative)
                }
                onClick={() =>
                  void download(
                    state.mode === "preview"
                      ? "report"
                      : (state.mode as ExportKind),
                  )
                }
              >
                {state.mode === "preview"
                  ? labels.report
                  : labels[state.mode as ExportKind]}
              </Button>
            </>
          ) : error ? (
            <Button variant="outline" onClick={close}>
              Close
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ) : null;

  return { start, dialog, open: Boolean(state) };
}
