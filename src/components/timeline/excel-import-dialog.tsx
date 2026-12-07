"use client";

import { useMemo, useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import { useAuthSession } from "@/hooks/use-auth-context";
import {
  commitLocalImport,
  reviewLocalWorkspace,
  useReportingStore,
} from "@/hooks/use-reporting-store";
import {
  importOptions,
  planImport,
  previousMappings,
  projectMatches,
  suggestedStatus,
  type ImportOptions,
} from "@/features/excel/import-plan";
import {
  sourceCounts,
  type ParsedTimeline,
} from "@/features/excel/parser-boundary";
import type { ImportBatch, ReportingDataset } from "@/types/domain";

const label = (s: string) =>
  s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
function Counts({ values }: { values: Record<string, number> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-5 gap-y-1 rounded border bg-muted/30 p-2 sm:grid-cols-3">
      {Object.entries(values).map(([k, v]) => (
        <div className="flex justify-between gap-2" key={k}>
          <dt>{label(k)}</dt>
          <dd className="font-mono">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
async function submit(form: FormData) {
  const response = await fetch("/api/workspace/excel-import", {
    method: "POST",
    body: form,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? "Import request failed.");
  return result;
}
export default function ExcelImportDialog({
  onClose,
  onView,
}: {
  onClose: () => void;
  onView: (start: string, end: string) => void;
}) {
  const { dataset, reloadWorkspace } = useReportingStore();
  const { effectiveRole, supabaseConfigured, user } = useAuthSession();
  const [file, setFile] = useState<File>();
  const [book, setBook] = useState<ParsedTimeline>();
  const [base, setBase] = useState<ReportingDataset>();
  const [revision, setRevision] = useState<string | null>(null);
  const [options, setOptions] = useState<ImportOptions>(() =>
    importOptions.parse({}),
  );
  const [step, setStep] = useState<"upload" | "review" | "confirm" | "done">(
    "upload",
  );
  const [busy, setBusy] = useState("");
  const running = useRef(false);
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    batch: ImportBatch;
    skipped: string[];
  }>();
  const admin = effectiveRole === "administrator";
  const plan = useMemo(
    () =>
      book && base
        ? planImport(
            base,
            book,
            options,
            effectiveRole,
            user?.id ?? "Local editor",
          )
        : null,
    [base, book, options, effectiveRole, user],
  );
  const counts = useMemo(() => (book ? sourceCounts(book) : null), [book]);
  const choose = (
    key: "projects" | "projectNames" | "statuses" | "activities",
    source: string,
    value: string,
  ) => setOptions((o) => ({ ...o, [key]: { ...o[key], [source]: value } }));
  const toggle = (key: "saveAliases" | "useImported", value: string) =>
    setOptions((o) => ({
      ...o,
      [key]: o[key].includes(value)
        ? o[key].filter((s) => s !== value)
        : [...o[key], value],
    }));

  async function read(selected: File) {
    if (running.current) return;
    running.current = true;
    setBusy("Reading workbook…");
    setError("");
    setFile(selected);
    try {
      if (!/\.xlsx$/i.test(selected.name) || selected.size > 8 * 1024 * 1024)
        throw Error("Select an .xlsx file up to 8 MiB.");
      const local = supabaseConfigured ? null : reviewLocalWorkspace();
      const form = new FormData();
      form.set("file", selected);
      form.set("action", "review");
      const data = await submit(form);
      setRevision(supabaseConfigured ? data.revision : local!.revision);
      setBook(data.book);
      const snapshot = data.base ?? local!.base;
      setBase(snapshot);
      setOptions(
        importOptions.parse(
          previousMappings(snapshot, data.book.fingerprint) ?? {},
        ),
      );
      setStep("review");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to parse workbook.",
      );
    } finally {
      running.current = false;
      setBusy("");
    }
  }
  async function confirm() {
    if (
      running.current ||
      !plan ||
      !base ||
      !file ||
      !book ||
      plan.issues.length ||
      (options.replace && !confirmReplacement)
    )
      return;
    running.current = true;
    setBusy("Saving import…");
    setError("");
    try {
      if (supabaseConfigured) {
        const form = new FormData();
        form.set("file", file);
        form.set("action", "confirm");
        form.set("revision", revision ?? "");
        form.set("options", JSON.stringify(options));
        form.set("fingerprint", book.fingerprint);
        form.set("replaceConfirmed", confirmReplacement ? "yes" : "no");
        const data = await submit(form);
        setResult(data);
        setStep("done");
        await reloadWorkspace(true);
      } else {
        await commitLocalImport(base, plan.next, revision);
        setResult({ batch: plan.batch, skipped: plan.skipped });
        setStep("done");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save import.");
    } finally {
      running.current = false;
      setBusy("");
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !running.current) onClose();
      }}
    >
      <DialogContent className="max-w-2xl break-words text-xs [&_select]:min-w-0 [&_select]:max-w-full [&_input[type=checkbox]]:accent-primary">
        <DialogHeader>
          <DialogTitle>
            {step === "done" ? "Excel import complete" : "Import Excel"}
          </DialogTitle>
          <DialogDescription>
            {step === "upload"
              ? "Select a weekly timeline workbook."
              : step === "done"
                ? result?.batch.fileName
                : `${file?.name} · ${Math.ceil((file?.size ?? 0) / 1024)} KB · ${book?.worksheet}`}
          </DialogDescription>
        </DialogHeader>
        {step === "upload" && (
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files[0];
              if (f) void read(f);
            }}
            className="flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed border-primary/40 bg-primary/5 p-6 focus-within:ring-2 focus-within:ring-ring"
          >
            <Upload size={18} />
            Drop an .xlsx workbook here or choose a file
            <input
              className="max-w-full text-muted-foreground file:mr-2 file:rounded-md file:border file:border-border file:bg-surface file:px-2 file:py-1 file:text-foreground"
              type="file"
              accept=".xlsx"
              disabled={!!busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void read(f);
              }}
            />
            {file && (
              <span>
                {file.name} · {Math.ceil(file.size / 1024)} KB
              </span>
            )}
          </label>
        )}
        {step === "upload" && dataset.importBatches.some((b) => b.details) && (
          <details className="mt-3">
            <summary>Recent imports</summary>
            {dataset.importBatches
              .filter((b) => b.details)
              .slice(0, 5)
              .map((b) => (
                <p key={b.id} className="mt-1">
                  {b.fileName} · {b.importedAt} · {b.id}
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => onView(b.details!.start, b.details!.end)}
                  >
                    View period
                  </Button>
                </p>
              ))}
          </details>
        )}
        {step === "review" && book && base && plan && counts && (
          <div className="space-y-4">
            <section>
              <h3 className="mb-1 font-semibold">
                Workbook · {plan.batch.details.start} through{" "}
                {plan.batch.details.end}
              </h3>
              <Counts values={counts} />
            </section>
            <section>
              <h3 className="font-semibold">Project mapping</h3>
              {book.projects.map((p) => {
                const matches = projectMatches(base.projects, p);
                return (
                  <div
                    key={p}
                    className="my-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto] items-center gap-2"
                  >
                    <span>{p}</span>
                    <NativeSelect
                      aria-label={`Project for ${p}`}
                      value={
                        options.projects[p] ??
                        (matches.length === 1 ? matches[0]!.id : "")
                      }
                      onChange={(e) => choose("projects", p, e.target.value)}
                    >
                      <option value="">Select project</option>
                      <option value="skip">Skip this project</option>
                      {base.projects
                        .filter((x) => !x.isArchived)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      {admin &&
                        (matches.length !== 1 || matches[0]?.isArchived) && (
                          <option value="new">Create new project</option>
                        )}
                    </NativeSelect>
                    {admin && (
                      <label className="whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={options.saveAliases.includes(p)}
                          onChange={() => toggle("saveAliases", p)}
                        />{" "}
                        Save alias
                      </label>
                    )}
                    {options.projects[p] === "new" && (
                      <label className="col-span-full grid grid-cols-[auto_1fr] items-center gap-2">
                        New project name
                        <Input
                          value={options.projectNames[p] ?? p.trim()}
                          onChange={(e) =>
                            choose("projectNames", p, e.target.value)
                          }
                          maxLength={250}
                        />
                      </label>
                    )}
                  </div>
                );
              })}
            </section>
            <section>
              <h3 className="font-semibold">Status mapping</h3>
              <p>Blank statuses stay unassigned on new activities.</p>
              {[
                ...new Set(
                  book.activities.map((a) => a.status.trim()).filter(Boolean),
                ),
              ].map((s) => (
                <label
                  key={s}
                  className="my-1 grid grid-cols-2 items-center gap-2"
                >
                  {s}
                  <NativeSelect
                    value={options.statuses[s] ?? suggestedStatus(base, s)}
                    onChange={(e) => choose("statuses", s, e.target.value)}
                  >
                    {base.statuses
                      .filter((x) => !x.isArchived)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    <option value="none">Unassigned</option>
                    {admin ? (
                      <option value="new">Create {s}</option>
                    ) : (
                      <option value="new" disabled>
                        Select an existing status
                      </option>
                    )}
                  </NativeSelect>
                </label>
              ))}
            </section>
            {plan.ambiguous.length > 0 && (
              <section className="space-y-2">
                <h3 className="font-semibold">Activity matches to review</h3>
                {plan.ambiguous.map((match) => (
                  <div key={match.row} className="space-y-1 rounded border p-2">
                    <p className="font-medium">{match.label}</p>
                    <p className="text-muted-foreground">
                      Excel row {match.row} · {match.reason}
                    </p>
                    <ul className="space-y-1 pl-3">
                      {match.candidates.map((candidate) => (
                        <li key={candidate.id}>
                          {candidate.label}
                          {candidate.used ? " · Already assigned" : ""}
                        </li>
                      ))}
                    </ul>
                    <NativeSelect
                      aria-label={`Activity match for ${match.label}, Excel row ${match.row}`}
                      value={options.activities[String(match.row)] ?? ""}
                      onChange={(e) =>
                        choose("activities", String(match.row), e.target.value)
                      }
                    >
                      <option value="">
                        Choose how to import this activity
                      </option>
                      <option value="new">Create New Activity</option>
                      {match.candidates.map((candidate) => (
                        <option
                          key={candidate.id}
                          value={candidate.id}
                          disabled={candidate.used}
                        >
                          {candidate.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                ))}
              </section>
            )}
            {plan.conflicts.map((conflict) => (
              <label key={conflict.key} className="block rounded border p-2">
                <span className="block font-medium">{conflict.label}</span>
                <p className="whitespace-pre-wrap">
                  Existing · {conflict.existing}
                </p>
                <p className="whitespace-pre-wrap">
                  Workbook · {conflict.incoming}
                </p>
                {conflict.reason && (
                  <p className="text-muted-foreground">{conflict.reason}</p>
                )}
                <input
                  type="checkbox"
                  checked={options.useImported.includes(conflict.key)}
                  onChange={() => toggle("useImported", conflict.key)}
                />{" "}
                Use workbook value
              </label>
            ))}
            <details>
              <summary className="cursor-pointer font-medium">
                Inspect activities, notes and weekly cells
              </summary>
              {book.activities.map((a) => (
                <details key={a.row} className="border-b py-1">
                  <summary>
                    {a.row} · {a.project} / {a.group && a.group + " / "}
                    {a.name} ({a.cells.length})
                  </summary>
                  <p className="whitespace-pre-wrap">{a.notes}</p>
                  {a.cells.map((c) => (
                    <div key={c.address} className="whitespace-pre-wrap pl-3">
                      {c.address} · {c.year}-{c.month} W{c.week} ·{" "}
                      {c.raw ?? (c.fill ? "Marker" : "Comment")}
                      {c.comments.map((v, i) => (
                        <p key={i}>{v.body}</p>
                      ))}
                    </div>
                  ))}
                </details>
              ))}
            </details>
            <label className="block">
              Import mode
              <NativeSelect
                className="ml-2"
                value={options.replace ? "replace" : "merge"}
                onChange={(e) =>
                  setOptions({
                    ...options,
                    replace: e.target.value === "replace",
                  })
                }
              >
                <option value="merge">Merge / Update Existing</option>
                <option value="replace">Replace Timeline Data</option>
              </NativeSelect>
            </label>
            <label className="block">
              <input
                type="checkbox"
                checked={options.markersAsOne}
                onChange={(e) =>
                  setOptions({ ...options, markersAsOne: e.target.checked })
                }
              />{" "}
              Count each non-numeric position as one
            </label>
            {options.replace && (
              <section className="space-y-1 rounded border border-border p-2">
                <h3 className="font-semibold">Replacement impact</h3>
                <p>
                  {plan.projectNames.join(", ") ||
                    "Select projects in Project mapping"}
                </p>
                <p>
                  {plan.scope.periods.length} workbook weeks ·{" "}
                  {plan.batch.details.start} through {plan.batch.details.end}
                </p>
                <p>
                  Replaces Excel and historical entries in the selected projects
                  and workbook weeks, including activities absent from this
                  file. Existing activity rows, manual entries and overrides,
                  recorded time, and linked or synchronized records are
                  preserved.
                </p>
                <p>
                  {plan.removals.length} existing entries to remove ·{" "}
                  {plan.counts.cellsUpdated} workbook cells to update
                </p>
              </section>
            )}
            {plan.removals.length > 0 && (
              <details>
                <summary>
                  Existing entries to remove ({plan.removals.length})
                </summary>
                {plan.removals.map((label, index) => (
                  <p key={index}>{label}</p>
                ))}
              </details>
            )}
            {plan.skipped.length > 0 && (
              <details>
                <summary>
                  Records kept or skipped ({plan.skipped.length})
                </summary>
                {plan.skipped.map((s, i) => (
                  <p key={i}>{s}</p>
                ))}
              </details>
            )}
            <section>
              <h3 className="font-semibold">Expected changes</h3>
              <Counts values={plan.counts} />
            </section>
            {book.warnings.map((w) => (
              <p key={w}>Warning · {w}</p>
            ))}
            {plan.issues.map((s, i) => (
              <p className="text-error" key={i}>
                Blocking · {s}
              </p>
            ))}
          </div>
        )}
        {step === "confirm" && plan && (
          <>
            <p className="mb-3">
              {options.replace
                ? `Replace timeline data for ${plan.projectNames.join(", ")} across ${plan.scope.periods.length} workbook weeks. This removes ${plan.removals.length} existing entries.`
                : "Confirm the reviewed changes to the Excel baseline."}
            </p>
            <Counts values={plan.counts} />
            {options.replace && (
              <label className="mt-3 block">
                <input
                  type="checkbox"
                  checked={confirmReplacement}
                  onChange={(e) => setConfirmReplacement(e.target.checked)}
                />{" "}
                I approve replacing the reviewed timeline data.
              </label>
            )}
          </>
        )}
        {step === "done" && result && (
          <>
            <Counts values={result.batch.details!.counts} />
            <p className="mt-2">Batch {result.batch.id}</p>
            <p>Skipped {result.skipped.length} · Unresolved conflicts 0</p>
            {result.skipped.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </>
        )}
        {busy && (
          <p role="status" className="mt-3 flex gap-2">
            <Loader2 className="animate-spin" size={14} />
            {busy}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-error">
            {error}
          </p>
        )}
        <DialogFooter className="flex-wrap">
          {step !== "done" && (
            <Button
              variant="outline"
              size="sm"
              disabled={!!busy}
              onClick={onClose}
            >
              Cancel
            </Button>
          )}
          {step === "review" && (
            <Button
              size="sm"
              disabled={!!plan?.issues.length}
              onClick={() => {
                setConfirmReplacement(false);
                setStep("confirm");
              }}
            >
              Review confirmation
            </Button>
          )}
          {step === "confirm" && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() => setStep("review")}
              >
                Back
              </Button>
              <Button
                size="sm"
                disabled={!!busy || (options.replace && !confirmReplacement)}
                onClick={() => void confirm()}
              >
                {options.replace ? "Confirm replacement" : "Confirm import"}
              </Button>
            </>
          )}
          {error && step === "confirm" && file && (
            <Button variant="outline" size="sm" onClick={() => void read(file)}>
              Reload review
            </Button>
          )}
          {step === "done" && !supabaseConfigured && plan && base && result && (
            <>
              {confirmUndo && (
                <span>
                  Restore the workspace to its state before this import?
                </span>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={async () => {
                  if (!confirmUndo) {
                    setConfirmUndo(true);
                    return;
                  }
                  if (running.current) return;
                  running.current = true;
                  setBusy("Restoring workspace…");
                  try {
                    await commitLocalImport(
                      plan.next,
                      base,
                      JSON.stringify(plan.next),
                    );
                    onClose();
                  } catch {
                    setError(
                      "Workspace changed after import. Undo is unavailable.",
                    );
                    setConfirmUndo(false);
                  } finally {
                    running.current = false;
                    setBusy("");
                  }
                }}
              >
                {confirmUndo ? "Confirm undo" : "Undo this import"}
              </Button>
            </>
          )}
          {step === "done" && result && (
            <Button
              size="sm"
              disabled={!!busy}
              onClick={async () => {
                try {
                  if (error && supabaseConfigured) await reloadWorkspace(true);
                  onView(
                    result.batch.details!.start,
                    result.batch.details!.end,
                  );
                } catch {
                  setError("Import saved. Workspace reload failed. Retry.");
                }
              }}
            >
              View Master Timeline
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
