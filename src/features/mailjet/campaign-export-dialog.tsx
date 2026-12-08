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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import { creativeQueryKey, loadCreative } from "./creative-preview";
import type { CreativeResult } from "./creative-model";
import {
  REPORT_HEADERS,
  REPORT_NOTE,
  TABLE_COLUMNS,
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

const PREVIEW_WIDTH = 1280;
const PREVIEW_HEIGHT = 720;

const labels: Record<ExportKind, string> = {
  report: "Full Report PNG",
  creative: "Email Creative PNG",
  statistics: "Statistics Table PNG",
  pptx: "PowerPoint Slide",
  zip: "PNG Reports (.zip)",
};

function PreviewStatisticsBlock({
  prepared,
  compact = false,
}: {
  prepared: PreparedCampaignReport;
  compact?: boolean;
}) {
  const { report } = prepared;
  return (
    <div
      className={
        compact
          ? "flex min-w-0 flex-col gap-3"
          : "flex min-h-0 min-w-0 flex-col justify-center gap-3.5"
      }
    >
      <h3
        className={
          compact
            ? "text-base font-semibold leading-tight text-[#171717]"
            : "text-[23px] font-semibold leading-tight text-[#171717]"
        }
      >
        {report.publishDate}
      </h3>
      <table
        className={
          compact
            ? "w-full table-fixed border-collapse text-xs text-[#171717]"
            : "w-full table-fixed border-collapse text-[15px] text-[#171717]"
        }
      >
        <colgroup>
          {TABLE_COLUMNS.map((ratio, index) => (
            <col key={index} style={{ width: `${ratio * 100}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr
            className={
              compact
                ? "bg-[#f5f5f5] text-xs font-semibold"
                : "bg-[#f5f5f5] text-[16px] font-semibold"
            }
          >
            {REPORT_HEADERS.map((header, column) => (
              <th
                key={header}
                className={`border border-[#e5e5e5] px-3.5 py-2 ${
                  column ? "text-right" : "text-left"
                }`}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row, rowIndex) => (
            <tr
              key={row[0]}
              className={rowIndex === 0 ? "bg-primary-subtle font-semibold dark:bg-primary-pastel" : "font-normal"}
            >
              {row.map((value, column) => (
                <td
                  key={column}
                  className={`border border-[#e5e5e5] px-3.5 tabular-nums ${
                    compact ? "py-1.5" : "py-[7px]"
                  } ${column ? "text-right" : "text-left"}`}
                >
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="space-y-1">
        <p
          className={
            compact
              ? "text-xs leading-snug text-[#525252]"
              : "text-[12.5px] leading-snug text-[#525252]"
          }
        >
          {REPORT_NOTE}
        </p>
        <p
          className={
            compact ? "text-[11px] text-[#525252]" : "text-[11.5px] text-[#525252]"
          }
        >
          Statistics retrieved: {report.statsRetrievedAt}
        </p>
      </div>
    </div>
  );
}

function PreviewCreativeSlot({
  prepared,
  creativeUrl,
}: {
  prepared: PreparedCampaignReport;
  creativeUrl?: string;
}) {
  if (creativeUrl) {
    const image = (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={creativeUrl}
        alt={`Email creative preview for ${prepared.report.name}`}
        className="max-h-full max-w-full object-contain"
      />
    );
    if (!prepared.creative?.fullImage) return image;
    return (
      <Tooltip>
        <TooltipTrigger asChild>{image}</TooltipTrigger>
        <TooltipContent>
          Creative excerpt · full email available separately
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="px-6 text-center">
      <p className="text-lg font-semibold text-[#171717]">
        {prepared.creative?.fullImage
          ? "Creative exceeds slide height"
          : "Statistics only"}
      </p>
      <p className="mt-1 text-sm text-[#525252]">
        {prepared.creative?.fullImage
          ? "See the full creative PNG"
          : "Original email creative unavailable"}
      </p>
    </div>
  );
}

function ResponsiveReportPreview({
  prepared,
  creativeUrl,
}: {
  prepared: PreparedCampaignReport;
  creativeUrl?: string;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setSize({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const isCompactMobile = size.width > 0 && size.width < 520;
  const scale =
    size.width > 0 && size.height > 0
      ? Math.min(size.width / PREVIEW_WIDTH, size.height / PREVIEW_HEIGHT, 1)
      : 0;
  const scaledWidth = Math.floor(PREVIEW_WIDTH * scale);
  const scaledHeight = Math.floor(PREVIEW_HEIGHT * scale);

  return (
    <div
      ref={viewportRef}
      className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden"
    >
      {isCompactMobile ? (
        <div className="flex max-h-full w-full flex-col gap-4 overflow-y-auto rounded-md border border-border bg-white p-4 text-[#171717]">
          <div className="flex min-h-[180px] items-center justify-center">
            <PreviewCreativeSlot prepared={prepared} creativeUrl={creativeUrl} />
          </div>
          <PreviewStatisticsBlock prepared={prepared} compact />
        </div>
      ) : (
        <div
          className="relative shrink-0 overflow-hidden rounded-md border border-border bg-white shadow-xs"
          style={
            scale > 0
              ? { width: scaledWidth, height: scaledHeight }
              : { width: "100%", aspectRatio: "16 / 9" }
          }
        >
          {scale > 0 ? (
            <div
              className="grid grid-cols-[44fr_56fr] gap-6 bg-white p-8 font-sans text-[#171717]"
              style={{
                width: PREVIEW_WIDTH,
                height: PREVIEW_HEIGHT,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
            >
              <div className="flex min-h-0 min-w-0 items-center justify-center">
                <PreviewCreativeSlot
                  prepared={prepared}
                  creativeUrl={creativeUrl}
                />
              </div>
              <PreviewStatisticsBlock prepared={prepared} />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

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
      const prepared: PreparedCampaignReport[] =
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
        mode === "preview" && prepared[0]?.creative?.image
          ? URL.createObjectURL(prepared[0].creative.image)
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
        className={
          state.mode === "preview"
            ? "flex w-[94vw] max-w-[1440px] max-h-[92dvh] flex-col gap-3 overflow-hidden p-4 sm:p-5"
            : "max-w-xl"
        }
      >
        <DialogHeader
          className={
            state.mode === "preview"
              ? "mb-0 shrink-0 border-b border-border/60 pb-2 pr-8"
              : undefined
          }
        >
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
        {state.mode === "preview" && prepared?.[0] ? (
          <ResponsiveReportPreview
            prepared={prepared[0]}
            creativeUrl={state.preview}
          />
        ) : null}
        {prepared && state.mode !== "preview" ? (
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
        {state.mode === "preview" && (state.message || generating) ? (
          <p role="status" className="shrink-0 text-xs text-muted-foreground">
            {generating ? "Generating download…" : state.message}
          </p>
        ) : null}
        <DialogFooter
          className={
            state.mode === "preview"
              ? "mt-0 shrink-0 flex-wrap pt-2.5"
              : "flex-wrap"
          }
        >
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
