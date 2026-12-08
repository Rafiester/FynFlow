"use client";

import { ClipboardCopy, ClipboardPaste, Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { useAuthSession } from "@/hooks/use-auth-context";
import { isReadOnlyViewer } from "@/lib/auth/permissions";
import {
  calculatePushReport,
  CTR_DESCRIPTION,
} from "@/lib/calculations/push-notification-report";
import {
  FIELDS,
  LABELS,
  METRICS,
  periodSchema,
  rowsSchema,
  VISIBLE_FIELDS,
  type Field,
  type ReportRow,
} from "./model";
import { PasteDialog, type PasteDialogState } from "./paste-dialog";
import {
  applyPaste,
  parseTsv,
  planPaste,
  tsvCell,
  type PasteField,
} from "./paste";
import { PerformanceHighlights } from "./performance-highlights";
import { formatCount } from "./ranking-visual-data";
import { formatCtr, ReportGrid } from "./report-grid";
import { useReportDraft } from "./use-report-draft";

type Report = ReturnType<typeof calculatePushReport>;

function subscribePeriod(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

export function PushNotificationReportView({
  initialPeriod,
}: {
  initialPeriod: string;
}) {
  const { effectiveRole, supabaseConfigured, user } = useAuthSession();
  const search = useSearchParams();
  const urlPeriod = periodSchema.safeParse(search.get("period")).data;
  const [showExtra, setShowExtra] = useState(false);
  const key = `pm-cortex:push-notifications:period:v1:${user?.id ?? "local"}`;
  const remembered = useSyncExternalStore(
    subscribePeriod,
    useCallback(() => {
      try {
        return periodSchema.safeParse(localStorage.getItem(key)).data;
      } catch {
        return undefined;
      }
    }, [key]),
    () => undefined,
  );
  const period = urlPeriod ?? remembered ?? initialPeriod;

  useEffect(() => {
    if (!urlPeriod) return;
    try {
      localStorage.setItem(key, urlPeriod);
    } catch {
      // The URL still holds the selection when browser preferences are unavailable.
    }
  }, [key, urlPeriod]);

  function selectPeriod(next: string) {
    const parsed = periodSchema.safeParse(next);
    if (!parsed.success) return;
    const url = new URL(window.location.href);
    url.searchParams.set("period", parsed.data);
    window.history.replaceState(null, "", url);
  }

  return (
    <div className="@container w-full space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PeriodInput period={period} onSelect={selectPeriod} />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="size-3.5 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
            checked={showExtra}
            onChange={(event) => setShowExtra(event.target.checked)}
          />
          Show Sent At and Status
        </label>
      </div>
      <PeriodReport
        key={`${key}:${period}`}
        period={period}
        showExtra={showExtra}
        shared={supabaseConfigured}
        userId={user?.id ?? "local"}
        editable={!isReadOnlyViewer(effectiveRole)}
      />
    </div>
  );
}

function PeriodInput({
  period,
  onSelect,
}: {
  period: string;
  onSelect: (value: string) => void;
}) {
  const [draft, setDraft] = useState({ period, value: period });
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs font-medium">
      Report period
      <Input
        type="month"
        placeholder="YYYY-MM"
        className="w-auto dark:scheme-dark"
        value={draft.period === period ? draft.value : period}
        onChange={(event) => {
          setDraft({ period, value: event.target.value });
          onSelect(event.target.value);
        }}
        onBlur={() => setDraft({ period, value: period })}
      />
    </label>
  );
}

function PeriodReport({
  period,
  showExtra,
  shared,
  userId,
  editable,
}: {
  period: string;
  showExtra: boolean;
  shared: boolean;
  userId: string;
  editable: boolean;
}) {
  const { rows, status, write, reload } = useReportDraft(
    period,
    shared,
    userId,
  );
  const [paste, setPaste] = useState<PasteDialogState | null>(null);
  const [undo, setUndo] = useState<ReportRow[] | null>(null);
  const [remove, setRemove] = useState<ReportRow | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const [notice, setNotice] = useState("");
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const report = useMemo(
    () => calculatePushReport(rows, period),
    [rows, period],
  );
  const fields = showExtra ? FIELDS : VISIBLE_FIELDS;
  const sourceRow = source ? rows.find((row) => row.id === source) : undefined;
  const sourceDetail = source
    ? report.details[rows.findIndex((row) => row.id === source)]
    : undefined;
  const loaded = status.phase !== "loading" && status.phase !== "load-error";
  const edit = editable && loaded;

  function update(next: ReportRow[]) {
    setUndo(null);
    setNotice("");
    write(next);
  }

  function editCell(id: string, field: Field, value: string) {
    if (!edit) return;
    update(
      rows.map((row) =>
        row.id === id
          ? { ...row, cells: { ...row.cells, [field]: value } }
          : row,
      ),
    );
  }

  function addRow() {
    const id = crypto.randomUUID();
    update([...rows, { id, cells: {} }]);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLInputElement>(
          `[data-index="${rows.length}"][data-field="name"]`,
        )
        ?.focus(),
    );
  }

  function apply(
    matrix: string[][],
    mapping: readonly PasteField[],
    start: number,
  ) {
    const result = applyPaste(rows, matrix, mapping, start, () =>
      crypto.randomUUID(),
    );
    if (!rowsSchema.safeParse(result.rows).success) {
      setPaste(
        (current) =>
          current && {
            ...current,
            error: "The pasted data contains unsupported characters.",
          },
      );
      setNotice("Could not paste the supplied text.");
      return;
    }
    setUndo(result.overwritten ? rows : null);
    write(result.rows);
    setPaste(null);
    setNotice(
      `Pasted ${matrix.length} ${matrix.length === 1 ? "row" : "rows"}.`,
    );
  }

  function preview(state: PasteDialogState) {
    try {
      const plan = planPaste(parseTsv(state.text), state.target);
      if (!plan.rows.length) {
        setPaste({ ...state, error: "There are no data rows to paste." });
      } else if (plan.needsMapping) {
        setPaste({ ...state, plan });
      } else {
        apply(plan.rows, plan.mapping, state.start);
      }
    } catch (error) {
      setPaste({
        ...state,
        error:
          error instanceof Error
            ? error.message
            : "The pasted text could not be read.",
      });
    }
  }

  async function copySummary() {
    const summary = buildSummary(period, report);
    try {
      await navigator.clipboard.writeText(summary);
      setNotice("Summary copied.");
    } catch {
      setCopyFallback(summary);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {editable ? (
            <>
              <Button
                disabled={!edit}
                onClick={() =>
                  setPaste({
                    text: "",
                    start:
                      rows.findLastIndex((row) =>
                        Object.values(row.cells).some((value) => value.trim()),
                      ) + 1,
                  })
                }
              >
                <ClipboardPaste className="size-3.5" aria-hidden="true" /> Paste
                Data
              </Button>
              <Button variant="outline" disabled={!edit} onClick={addRow}>
                <Plus className="size-3.5" aria-hidden="true" /> Add Row
              </Button>
            </>
          ) : null}
          <Button
            variant="outline"
            disabled={!loaded || !report.activeRows}
            onClick={() => void copySummary()}
          >
            <ClipboardCopy className="size-3.5" aria-hidden="true" /> Copy
            Summary
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span role="status">{notice}</span>
          {undo ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                update(undo);
                setNotice("Paste undone.");
              }}
            >
              Undo Paste
            </Button>
          ) : null}
          {status.phase === "saving" ? (
            <span>Saving…</span>
          ) : status.phase === "saved" ? (
            <span>Saved</span>
          ) : null}
        </div>
      </div>

      {status.error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-md border border-error/30 px-3 py-2 text-xs text-error"
        >
          {status.error}
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              if (status.conflict) setConfirmReload(true);
              else if (status.phase === "load-error") reload();
              else write(rows);
            }}
          >
            {status.conflict ? "Load latest" : "Retry"}
          </Button>
        </div>
      ) : null}

      {!loaded ? (
        status.phase === "loading" ? (
          <p role="status" className="text-xs text-muted-foreground">
            Loading report…
          </p>
        ) : null
      ) : (
        <>
          <Summary report={report} />
          {report.dateMismatches > 0 ? (
            <p className="text-xs text-muted-foreground">
              {report.dateMismatches}{" "}
              {report.dateMismatches === 1
                ? "timestamp falls"
                : "timestamps fall"}{" "}
              outside the selected period. All entered rows are included.
            </p>
          ) : null}
          <Card className="w-full min-w-0">
            <ReportGrid
              rows={rows}
              report={report}
              fields={fields}
              editable={edit}
              onEdit={editCell}
              onPaste={(text, start, target) =>
                preview({ text, start, target })
              }
              onRemove={setRemove}
              onSourceCtr={(row) => setSource(row.id)}
            />
          </Card>
          <PerformanceHighlights
            top={report.top}
            bottom={report.bottom}
            period={period}
          />
        </>
      )}

      {paste ? (
        <PasteDialog
          state={paste}
          onChange={setPaste}
          onClose={() => setPaste(null)}
          onSubmit={preview}
          onApply={apply}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(remove)}
        title="Remove notification row?"
        description={
          remove?.cells.name ||
          "This will remove the selected row from the report."
        }
        action="Remove Row"
        onClose={() => setRemove(null)}
        onConfirm={() => {
          update(rows.filter((row) => row.id !== remove?.id));
          setRemove(null);
        }}
      />
      <ConfirmDialog
        open={confirmReload}
        title="Load the latest report?"
        description="Your unsaved edits for this period will be discarded."
        action="Discard Edits"
        onClose={() => setConfirmReload(false)}
        onConfirm={() => {
          setConfirmReload(false);
          setUndo(null);
          reload();
        }}
      />

      {sourceRow ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSource(null);
          }}
        >
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Source CTR</DialogTitle>
              <DialogDescription>
                {CTR_DESCRIPTION} Calculated CTR is{" "}
                {formatCtr(sourceDetail?.ctr ?? null)}.
              </DialogDescription>
            </DialogHeader>
            <Input
              aria-label="Pasted source CTR"
              value={sourceRow.cells.sourceCtr ?? ""}
              aria-invalid={Boolean(sourceDetail?.errors.sourceCtr)}
              onChange={(event) =>
                editCell(sourceRow.id, "sourceCtr", event.target.value)
              }
            />
            {sourceDetail?.errors.sourceCtr || sourceDetail?.ctrDiffers ? (
              <p className="mt-2 text-xs text-warning">
                {sourceDetail.errors.sourceCtr ??
                  "Source CTR differs from calculated CTR at workbook precision."}
              </p>
            ) : null}
            <DialogFooter>
              <Button onClick={() => setSource(null)}>Done</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {copyFallback !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setCopyFallback(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Copy Summary</DialogTitle>
              <DialogDescription>
                Select and copy the summary text.
              </DialogDescription>
            </DialogHeader>
            <Textarea
              aria-label="Summary TSV"
              className="min-h-36"
              value={copyFallback}
              readOnly
              onFocus={(event) => event.target.select()}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function Summary({ report }: { report: Report }) {
  const stats: {
    label: string;
    value: string;
    note?: string;
    title?: string;
  }[] = [
    { label: "Notifications", value: formatCount.format(report.notifications) },
    ...(["delivered", "clicked"] as const).map((metric) => ({
      label: `Total ${LABELS[metric]}`,
      value:
        report.totals[metric] === null
          ? "—"
          : formatCount.format(report.totals[metric]),
      note: report.missing[metric]
        ? `${report.missing[metric]} named rows incomplete`
        : undefined,
    })),
    {
      label: "Workbook CTR",
      value: formatCtr(report.ctr),
      note:
        report.ctrRows < report.activeRows
          ? `${report.ctrRows} of ${report.activeRows} rows included`
          : undefined,
      title: CTR_DESCRIPTION,
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-border bg-border @md:grid-cols-4">
      {stats.map(({ label, value, note, title }) => (
        <div key={label} className="bg-surface px-3 py-2" title={title}>
          <dt className="text-[11px] font-medium text-muted-foreground">
            {label}
          </dt>
          <dd className="tabular-nums-mono text-base font-semibold">{value}</dd>
          {note ? (
            <dd className="text-[10px] text-muted-foreground">{note}</dd>
          ) : null}
        </div>
      ))}
      <div className="col-span-full bg-surface px-3 py-1.5 text-[10px] text-muted-foreground">
        {CTR_DESCRIPTION}
      </div>
    </dl>
  );
}

function buildSummary(period: string, report: Report) {
  const lines: (string | number | bigint)[][] = [
    ["Push Notification Report", period],
    ["Notifications", report.notifications],
    ["Metric", "Total", "Named rows incomplete"],
    ...METRICS.map((metric) => [
      LABELS[metric],
      report.totals[metric] ?? "",
      report.missing[metric],
    ]),
    [
      "Workbook CTR",
      formatCtr(report.ctr),
      `${report.ctrRows} of ${report.activeRows} rows included`,
    ],
    [],
    ["Top 3 Notification Clicked"],
    ["Name", "Clicked"],
    ...report.top.map(({ name, clicked }) => [name, clicked]),
    [],
    ["Bottom 3 Notification Clicked"],
    ["Name", "Clicked"],
    ...report.bottom.map(({ name, clicked }) => [name, clicked]),
  ];
  return lines.map((line) => line.map(tsvCell).join("\t")).join("\n");
}

function ConfirmDialog({
  open,
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="whitespace-pre-wrap wrap-anywhere">
            {description}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
