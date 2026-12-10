"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Lock,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { formatMonthLabel } from "@/lib/utils/date";
import { sanitizeRichTextHtml } from "@/lib/utils/sanitize-html";
import { deriveStatusPalette } from "@/lib/utils/status-colors";
import { plainDocument } from "@/features/excel/parser-boundary";
import {
  NO_COLOR_OVERRIDE,
  TIMELINE_COLOR_PALETTE,
  resolveTimelineDisplayColor,
} from "@/lib/utils/timeline-colors";
import {
  resolveEffectivePopupMode,
  resolveViewModeCommentHtml,
  type TimelinePopupMode,
} from "@/lib/utils/timeline-cell-interaction";
import type {
  ActivityStatusMaster,
  RichTextJson,
  TimelineCell,
} from "@/types/domain";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Switch,
} from "@/components/ui/controls";
import {
  EMPTY_RICH_TEXT_DOC,
  RichTextEditorField,
  usePmRichTextEditor,
} from "@/components/timeline/rich-text-editor";
import { cn } from "@/lib/utils/cn";

export interface EditTimelineDialogProps {
  cell: TimelineCell | null;
  mode?: TimelinePopupMode;
  projectName: string;
  activityGroupName?: string | null;
  rowName: string;
  activityStatus?: ActivityStatusMaster | null;
  readOnly?: boolean;
  onModeChange?: (mode: TimelinePopupMode) => void;
  onClose: () => void;
}

type RestoreScope = "count" | "comment" | "all";
type PendingExitIntent = "close" | "view" | null;

export function TimelineCellDialog({
  cell,
  mode = "view",
  projectName,
  activityGroupName = null,
  rowName,
  activityStatus = null,
  readOnly = false,
  onModeChange,
  onClose,
}: EditTimelineDialogProps) {
  const effectiveMode = resolveEffectivePopupMode(mode, !readOnly);

  return (
    <Dialog
      open={cell !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      {cell ? (
        <TimelineCellDialogInner
          key={cell.cellKey}
          cell={cell}
          mode={effectiveMode}
          projectName={projectName}
          activityGroupName={activityGroupName}
          rowName={rowName}
          activityStatus={activityStatus}
          readOnly={readOnly}
          onModeChange={onModeChange}
          onClose={onClose}
        />
      ) : null}
    </Dialog>
  );
}

export default TimelineCellDialog;

function SourceBreakdownPanel({ cell }: { cell: TimelineCell }) {
  const historicalEntries = cell.entries.filter((e) => e.source === "excel");
  const manualEntries = cell.entries.filter((e) => e.source === "manual");

  return (
    <div
      data-lenis-prevent
      className="max-h-48 space-y-3 overflow-y-auto px-3.5 py-3 text-[13px]"
    >
      {cell.linkedTasks.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-muted-foreground">
            Original Klaarin Tasks ({cell.linkedTasks.length})
          </div>
          <ul className="space-y-1.5">
            {cell.linkedTasks.map((t) => (
              <li
                key={t.id}
                className="flex items-start justify-between gap-2 text-foreground"
              >
                <span className="break-words">
                  <span className="tabular-nums-mono mr-1.5 font-medium text-muted-foreground">
                    {t.klaarinTaskId}
                  </span>
                  {t.title}
                </span>
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] capitalize text-muted-foreground">
                  {t.status.replace("_", " ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {historicalEntries.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-muted-foreground">
            Historical Excel Activities ({historicalEntries.length})
          </div>
          <ul className="space-y-1 text-foreground">
            {historicalEntries.map((e) => (
              <li key={e.id} className="break-words">
                • {e.title}
                {e.notes ? (
                  <span className="text-muted-foreground"> — {e.notes}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {manualEntries.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-muted-foreground">
            Manual Activities ({manualEntries.length})
          </div>
          <ul className="space-y-1 text-foreground">
            {manualEntries.map((e) => (
              <li key={e.id} className="break-words">
                • {e.title}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {cell.linkedTasks.length === 0 &&
      historicalEntries.length === 0 &&
      manualEntries.length === 0 ? (
        <p className="text-muted-foreground">
          No underlying source tasks or historical records in this weekly
          bucket.
        </p>
      ) : null}
    </div>
  );
}

function TimelineCellDialogInner({
  cell,
  mode,
  projectName,
  activityGroupName,
  rowName,
  activityStatus,
  readOnly,
  onModeChange,
  onClose,
}: {
  cell: TimelineCell;
  mode: TimelinePopupMode;
  projectName: string;
  activityGroupName: string | null;
  rowName: string;
  activityStatus: ActivityStatusMaster | null;
  readOnly: boolean;
  onModeChange?: (mode: TimelinePopupMode) => void;
  onClose: () => void;
}) {
  const {
    saveTimelineCellEdit,
    restoreCountOverride,
    restoreOriginalComment,
    resetManualOverride,
  } = useReportingStore();

  const sourceDocument = useMemo<RichTextJson>(
    () =>
      cell.generatedComments.length > 0
        ? (plainDocument(cell.generatedComments.join("\n")) as RichTextJson)
        : EMPTY_RICH_TEXT_DOC,
    [cell.generatedComments],
  );

  const initialContent = useMemo<RichTextJson>(() => {
    if (cell.commentJson) return cell.commentJson;
    if (cell.manualComment.trim()) {
      return {
        type: "doc",
        content: cell.manualComment.split("\n").map((line) => ({
          type: "paragraph",
          content: line ? [{ type: "text", text: line }] : [],
        })),
      } satisfies RichTextJson;
    }
    return sourceDocument;
  }, [cell.commentJson, cell.manualComment, sourceDocument]);

  const [countValue, setCountValue] = useState<number>(cell.finalCount);
  const [protectChanges, setProtectChanges] = useState<boolean>(cell.isLocked);
  const [cellColor, setCellColor] = useState<string | null>(cell.cellColor);
  const [commentDirty, setCommentDirty] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const [pendingExit, setPendingExit] = useState<PendingExitIntent>(null);
  const [restoreScope, setRestoreScope] = useState<RestoreScope | null>(null);

  const effectiveMode = resolveEffectivePopupMode(mode, !readOnly);
  const isViewMode = effectiveMode === "view";

  const countDirty = countValue !== cell.finalCount;
  const lockDirty = protectChanges !== cell.isLocked;
  const colorDirty = cellColor !== cell.cellColor;
  const isDirty =
    !isViewMode && (countDirty || lockDirty || colorDirty || commentDirty);

  const editor = usePmRichTextEditor({
    initialContent,
    editable: !readOnly && effectiveMode === "edit",
    ariaLabel: "Timeline comment rich text editor",
    editorClassName: "min-h-[200px] max-h-[340px]",
    onUpdate: () => {
      setCommentDirty(true);
      setSaveError(null);
    },
  });

  // Sync draft state when returning to View Mode or after cell updates cleanly outside dirty edits
  const resetDraftsFromCell = useCallback(() => {
    setCountValue(cell.finalCount);
    setProtectChanges(cell.isLocked);
    setCellColor(cell.cellColor);
    setCommentDirty(false);
    setSaveError(null);
    editor?.commands.setContent(initialContent);
  }, [cell, editor, initialContent]);

  useEffect(() => {
    if (!savedNotice) return;
    const timer = window.setTimeout(() => setSavedNotice(false), 2600);
    return () => window.clearTimeout(timer);
  }, [savedNotice]);

  // Ensure keyboard F2 inside View Mode transitions cleanly into Edit Mode
  useEffect(() => {
    if (!isViewMode || readOnly || !onModeChange) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F2" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        resetDraftsFromCell();
        onModeChange("edit");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isViewMode, onModeChange, readOnly, resetDraftsFromCell]);

  const handleSave = useCallback(() => {
    if (readOnly || !editor || isViewMode) return;
    setSaveError(null);

    try {
      const normalizedCount =
        countValue === cell.finalCount
          ? cell.finalCount
          : Math.max(0, Math.min(999, Math.round(countValue)));
      const overriddenCount =
        cell.hasManualOverride || normalizedCount !== cell.baseCount
          ? normalizedCount === cell.baseCount
            ? null
            : normalizedCount
          : null;

      const trimmedPlainText = editor.getText({ blockSeparator: "\n" }).trim();
      const hasSourceComments =
        cell.generatedComments.length > 0 ||
        cell.entries.some((e) => !e.excel && Boolean(e.notes || e.title));

      saveTimelineCellEdit({
        projectId: cell.projectId,
        rowId: cell.rowId,
        year: cell.year,
        month: cell.month,
        week: cell.week,
        overriddenCount,
        isLocked: protectChanges,
        ...(colorDirty ? { cellColor } : {}),
        ...(commentDirty
          ? trimmedPlainText.length > 0
            ? {
                comment: {
                  plainText: trimmedPlainText,
                  commentJson: editor.getJSON() as RichTextJson,
                  commentHtml: sanitizeRichTextHtml(editor.getHTML()),
                  sourceSnapshot: cell.generatedComments.join("\n"),
                },
              }
            : { clearComment: { hasSourceComments } }
          : {}),
      });

      setCommentDirty(false);
      setSavedNotice(true);
      if (onModeChange) {
        onModeChange("view");
      } else {
        onClose();
      }
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : "Could not save timeline changes. Please try again.",
      );
    }
  }, [
    cell,
    cellColor,
    colorDirty,
    commentDirty,
    countValue,
    editor,
    isViewMode,
    onClose,
    onModeChange,
    protectChanges,
    readOnly,
    saveTimelineCellEdit,
  ]);

  const requestExit = useCallback(
    (intent: Exclude<PendingExitIntent, null>) => {
      if (isDirty) {
        setPendingExit(intent);
        return;
      }
      if (intent === "view" && onModeChange) {
        resetDraftsFromCell();
        onModeChange("view");
      } else {
        onClose();
      }
    },
    [isDirty, onClose, onModeChange, resetDraftsFromCell],
  );

  // Ctrl/Cmd + S shortcut while editing
  useEffect(() => {
    if (isViewMode || readOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, isViewMode, readOnly]);

  const handleConfirmRestore = () => {
    if (!restoreScope) return;

    if (restoreScope === "count" || restoreScope === "all") {
      if (restoreScope === "count") {
        restoreCountOverride(cell.cellKey);
      }
      setCountValue(cell.baseCount);
    }

    if (restoreScope === "comment" || restoreScope === "all") {
      if (restoreScope === "comment") {
        restoreOriginalComment(cell.cellKey);
      }
      editor?.commands.setContent(sourceDocument);
      setCommentDirty(false);
    }

    if (restoreScope === "all") {
      resetManualOverride(cell.cellKey);
      setProtectChanges(false);
      setCellColor(null);
    }

    setRestoreScope(null);
  };

  const monthLabel = formatMonthLabel(cell.year, cell.month, "long");
  const historicalEntries = cell.entries.filter((e) => e.source === "excel");
  const manualEntries = cell.entries.filter((e) => e.source === "manual");
  const canRestoreCount = cell.hasManualOverride || countValue !== cell.baseCount;
  const canRestoreComment = cell.hasCommentOverride || commentDirty;
  const hasAnyManualData =
    canRestoreCount ||
    canRestoreComment ||
    cell.isLocked ||
    Boolean(cell.cellColor) ||
    Boolean(cell.manualComment);

  const importedFill = cell.entries.find((e) => e.excel)?.excel?.fill ?? null;
  const viewSwatch = useMemo(() => {
    if (cell.cellColor === NO_COLOR_OVERRIDE) return null;
    return resolveTimelineDisplayColor(cell.cellColor ?? importedFill);
  }, [cell.cellColor, importedFill]);

  const editSwatch = useMemo(() => {
    if (cellColor === NO_COLOR_OVERRIDE) return null;
    return resolveTimelineDisplayColor(cellColor ?? importedFill);
  }, [cellColor, importedFill]);

  const formattedViewHtml = useMemo(
    () => resolveViewModeCommentHtml(cell),
    [cell],
  );

  const statusBadgeStyle = useMemo(() => {
    if (!activityStatus) return undefined;
    const p = deriveStatusPalette(activityStatus.colorHex);
    return {
      "--st-bg": p.lightBg,
      "--st-fg": p.lightText,
      "--st-bd": p.lightBorder,
      "--st-dark-bg": p.darkBg,
      "--st-dark-fg": p.darkText,
      "--st-dark-bd": p.darkBorder,
    } as React.CSSProperties;
  }, [activityStatus]);

  return (
    <>
      <DialogContent
        className="flex max-h-[88dvh] w-[calc(100vw-2rem)] max-w-[740px] flex-col overflow-hidden rounded-[12px] border border-border bg-surface p-0 text-foreground shadow-overlay"
        onEscapeKeyDown={(e) => {
          if (isDirty) {
            e.preventDefault();
            setPendingExit("close");
          }
        }}
        onInteractOutside={(e) => {
          if (isDirty) {
            e.preventDefault();
            setPendingExit("close");
          }
        }}
      >
        {/* Header */}
        <DialogHeader className="mb-0 shrink-0 border-b border-border px-5 py-4 pr-12 sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-[20px] font-semibold leading-tight tracking-tight sm:text-[21px]">
              {isViewMode ? "Timeline Details" : "Edit Timeline"}
            </DialogTitle>
            {savedNotice && isViewMode ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-status-success-surface px-2.5 py-0.5 text-[12px] font-medium text-status-success-foreground">
                <Check className="h-3 w-3" aria-hidden="true" />
                Saved
              </span>
            ) : null}
          </div>

          <DialogDescription className="sr-only">
            {isViewMode
              ? `Read-only timeline details for ${rowName} (${monthLabel} W${cell.week})`
              : `Edit timeline cell for ${rowName} (${monthLabel} W${cell.week})`}
          </DialogDescription>

          {/* 1. Project & activity group breadcrumb */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
            <span className="font-medium text-foreground">{projectName}</span>
            {activityGroupName ? (
              <>
                <span aria-hidden="true">/</span>
                <span>{activityGroupName}</span>
              </>
            ) : null}
          </div>

          {/* 2. Prominent Activity Name + Period + Metadata */}
          <h2 className="mt-1 text-[22px] font-semibold leading-snug tracking-tight text-foreground sm:text-[24px]">
            {rowName}
          </h2>

          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <span>
                {monthLabel} · W{cell.week}
              </span>
              <span className="tabular-nums-mono font-normal text-muted-foreground">
                ({cell.dateRangeLabel})
              </span>
            </span>

            {activityStatus ? (
              <span
                style={statusBadgeStyle}
                className="inline-flex items-center rounded-md border border-[var(--st-bd)] bg-[var(--st-bg)] px-2 py-0.5 text-[12px] font-medium text-[var(--st-fg)] dark:border-[var(--st-dark-bd)] dark:bg-[var(--st-dark-bg)] dark:text-[var(--st-dark-fg)]"
              >
                {activityStatus.name}
              </span>
            ) : null}

            {isViewMode ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[12px] text-foreground">
                <span
                  aria-hidden="true"
                  style={
                    viewSwatch
                      ? ({
                          "--sw-light": viewSwatch.lightBg,
                          "--sw-dark": viewSwatch.darkBg,
                        } as React.CSSProperties)
                      : undefined
                  }
                  className={cn(
                    "h-3 w-3 rounded-[3px] border border-border-strong",
                    viewSwatch
                      ? "bg-[var(--sw-light)] dark:bg-[var(--sw-dark)]"
                      : "bg-surface",
                  )}
                />
                <span>
                  {viewSwatch
                    ? viewSwatch.label
                    : cell.cellColor === NO_COLOR_OVERRIDE
                      ? "No Color"
                      : "Default"}
                </span>
              </span>
            ) : null}

            {isViewMode && cell.isLocked ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-0.5 text-[12px] font-medium text-foreground">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Protected
              </span>
            ) : null}
          </div>
        </DialogHeader>

        {/* Scrollable Body */}
        <div
          data-lenis-prevent
          className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6"
        >
          {isViewMode ? (
            <div className="space-y-5">
              {/* Read-only Activity Update / Comment */}
              <section aria-labelledby="view-activity-update-label" className="space-y-2">
                <h3
                  id="view-activity-update-label"
                  className="text-[14px] font-medium text-muted-foreground"
                >
                  Activity Update
                </h3>
                {formattedViewHtml ? (
                  <div
                    className="tiptap-prose rounded-lg border border-border/75 bg-muted/15 px-4 py-3.5 text-[16px] leading-[1.65] text-foreground break-words"
                    dangerouslySetInnerHTML={{ __html: formattedViewHtml }}
                  />
                ) : (
                  <p className="rounded-lg border border-dashed border-border bg-muted/10 px-4 py-3 text-[15px] leading-relaxed text-muted-foreground">
                    No activity update for this period.
                  </p>
                )}
              </section>

              {/* Collapsible Source Information */}
              <div className="rounded-lg border border-border">
                <button
                  type="button"
                  aria-expanded={sourceOpen}
                  onClick={() => setSourceOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-lg px-3.5 py-2.5 text-left text-[14px] font-medium text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {sourceOpen ? (
                      <ChevronDown
                        className="h-4 w-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronRight
                        className="h-4 w-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                    Source Information
                  </span>
                  <span className="tabular-nums-mono text-[13px] font-normal text-muted-foreground">
                    Source count: {cell.baseCount} · {cell.linkedTasks.length}{" "}
                    Klaarin · {historicalEntries.length} Excel ·{" "}
                    {manualEntries.length} Manual
                  </span>
                </button>

                {sourceOpen ? (
                  <div className="border-t border-border bg-muted/15">
                    <SourceBreakdownPanel cell={cell} />
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {saveError ? (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/40 bg-primary-subtle px-3.5 py-2.5 text-[13px] text-primary-text"
                >
                  {saveError}
                </div>
              ) : null}

              {/* 3. Cell Color Palette */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <span className="text-[14px] font-medium text-foreground">
                  Cell Color
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {TIMELINE_COLOR_PALETTE.map((swatch) => {
                    const active = editSwatch?.id === swatch.id;
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        aria-label={`Color ${swatch.label}`}
                        aria-pressed={active}
                        title={swatch.label}
                        onClick={() => {
                          setCellColor(swatch.lightBg);
                          setSaveError(null);
                        }}
                        style={
                          {
                            "--sw-light": swatch.lightBg,
                            "--sw-dark": swatch.darkBg,
                          } as React.CSSProperties
                        }
                        className={cn(
                          "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] border border-border bg-[var(--sw-light)] transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-[var(--sw-dark)]",
                          active &&
                            "ring-2 ring-foreground ring-offset-1 ring-offset-surface",
                        )}
                      >
                        {active ? (
                          <Check className="h-3.5 w-3.5 text-foreground" aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    aria-pressed={cellColor === NO_COLOR_OVERRIDE || !editSwatch}
                    onClick={() => {
                      const hasFallback =
                        cell.entries.length > 0 ||
                        cell.linkedTasks.length > 0 ||
                        cell.baseCount > 0;
                      setCellColor(hasFallback ? NO_COLOR_OVERRIDE : null);
                      setSaveError(null);
                    }}
                    className={cn(
                      "inline-flex h-6 cursor-pointer items-center rounded-[5px] border border-border bg-surface px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      (cellColor === NO_COLOR_OVERRIDE || !editSwatch) &&
                        "border-border-strong text-foreground ring-1 ring-border-strong",
                    )}
                  >
                    No Color
                  </button>
                </div>
              </div>

              {/* 4. Activity Update / Comment Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-medium text-foreground">
                    Activity Update
                  </span>
                  {cell.hasCommentOverride || commentDirty ? (
                    <span className="text-[12px] text-muted-foreground">
                      {commentDirty ? "Unsaved changes" : "Manual comment"}
                    </span>
                  ) : null}
                </div>
                <RichTextEditorField editor={editor} readOnly={readOnly} />
              </div>

              {/* 5. Protect Manual Changes Setting */}
              <div className="flex items-center justify-between gap-4 border-t border-border/75 pt-3.5">
                <div className="space-y-0.5">
                  <div className="text-[14px] font-medium text-foreground">
                    Protect Manual Changes
                  </div>
                  <div className="text-[12px] text-muted-foreground">
                    Keep manual edits safe when scheduled Klaarin syncs run.
                  </div>
                </div>
                <Switch
                  checked={protectChanges}
                  onCheckedChange={(checked) => {
                    setProtectChanges(checked);
                    setSaveError(null);
                  }}
                  aria-label="Protect Manual Changes"
                />
              </div>

              {/* 6. Collapsible Advanced & Source Information (Collapsed by Default) */}
              <div className="rounded-lg border border-border">
                <button
                  type="button"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-lg px-3.5 py-2.5 text-left text-[14px] font-medium text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {advancedOpen ? (
                      <ChevronDown
                        className="h-4 w-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronRight
                        className="h-4 w-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                    Advanced &amp; Source Information
                  </span>
                  <span className="tabular-nums-mono text-[13px] font-normal text-muted-foreground">
                    Count: {countValue} · {cell.linkedTasks.length} Klaarin ·{" "}
                    {historicalEntries.length} Excel · {manualEntries.length}{" "}
                    Manual
                  </span>
                </button>

                {advancedOpen ? (
                  <div className="divide-y divide-border border-t border-border bg-muted/15">
                    {/* Moved Activity Count controls into Advanced */}
                    <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                      <div className="space-y-0.5">
                        <label
                          htmlFor="edit-timeline-count"
                          className="text-[13px] font-medium text-foreground"
                        >
                          Activity Count Override
                        </label>
                        <div className="text-[12px] text-muted-foreground">
                          Source baseline: {cell.baseCount}
                        </div>
                      </div>
                      <div className="inline-flex items-center rounded-md border border-border bg-surface">
                        <button
                          type="button"
                          aria-label="Decrease activity count"
                          disabled={countValue <= 0}
                          onClick={() =>
                            setCountValue((v) => Math.max(0, v - 1))
                          }
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center border-r border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <input
                          id="edit-timeline-count"
                          type="number"
                          min={0}
                          max={999}
                          inputMode="numeric"
                          value={countValue}
                          onChange={(e) => {
                            const parsed = Number(e.target.value);
                            if (Number.isNaN(parsed)) return;
                            setCountValue(
                              Math.max(0, Math.min(999, Math.round(parsed))),
                            );
                          }}
                          className="tabular-nums-mono h-8 w-14 bg-transparent text-center text-[13px] font-semibold text-foreground focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label="Increase activity count"
                          disabled={countValue >= 999}
                          onClick={() =>
                            setCountValue((v) => Math.min(999, v + 1))
                          }
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center border-l border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <SourceBreakdownPanel cell={cell} />
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {/* Fixed Footer */}
        <DialogFooter className="mt-0 shrink-0 flex-wrap justify-between border-t border-border px-5 py-3 sm:px-6">
          {isViewMode ? (
            <>
              <span className="hidden text-[12px] text-muted-foreground sm:inline">
                {!readOnly
                  ? "Double-click a cell or press F2 to edit"
                  : "Read-only timeline view"}
              </span>
              <div className="ml-auto flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  className="h-9"
                >
                  Close
                </Button>
                {!readOnly && onModeChange ? (
                  <Button
                    type="button"
                    onClick={() => {
                      resetDraftsFromCell();
                      onModeChange("edit");
                    }}
                    className="h-9"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit Timeline
                  </Button>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                {onModeChange ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => requestExit("view")}
                    className="h-9 px-2.5 text-muted-foreground"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Details
                  </Button>
                ) : null}
                {!readOnly && hasAnyManualData ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-9"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Restore to Source
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {canRestoreCount ? (
                        <DropdownMenuItem
                          onSelect={() => setRestoreScope("count")}
                        >
                          Restore Count Only ({cell.baseCount})
                        </DropdownMenuItem>
                      ) : null}
                      {canRestoreComment ? (
                        <DropdownMenuItem
                          onSelect={() => setRestoreScope("comment")}
                        >
                          Restore Comment Only
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem
                        onSelect={() => setRestoreScope("all")}
                        className="text-error focus:text-error"
                      >
                        Restore All to Source
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>

              <div className="ml-auto flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => requestExit("close")}
                  className="h-9"
                >
                  Cancel
                </Button>
                <Button type="button" onClick={handleSave} className="h-9">
                  Save Changes
                </Button>
              </div>
            </>
          )}
        </DialogFooter>
      </DialogContent>

      {/* Unsaved Changes Confirmation */}
      <Dialog
        open={pendingExit !== null}
        onOpenChange={(open) => !open && setPendingExit(null)}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Discard Unsaved Changes?</DialogTitle>
            <DialogDescription>
              You have unsaved edits in this timeline cell. Continuing will
              discard your changes and keep the existing data.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingExit(null)}>
              Keep Editing
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const intent = pendingExit;
                setPendingExit(null);
                resetDraftsFromCell();
                if (intent === "view" && onModeChange) {
                  onModeChange("view");
                } else {
                  onClose();
                }
              }}
            >
              Discard Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Restore Confirmation */}
      <Dialog
        open={restoreScope !== null}
        onOpenChange={(open) => !open && setRestoreScope(null)}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>
              {restoreScope === "count"
                ? "Restore Original Count?"
                : restoreScope === "comment"
                  ? "Restore Original Comment?"
                  : "Restore Original Data?"}
            </DialogTitle>
            <DialogDescription>
              {restoreScope === "count"
                ? `Reset reported activity count back to the source count (${cell.baseCount})? Your edited comment will remain preserved.`
                : restoreScope === "comment"
                  ? "Replace your edited comment with the original source task titles? Your activity count override will remain preserved."
                  : "Discard all manual count, comment, color, and lock overrides on this cell and restore original source data?"}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreScope(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleConfirmRestore}>
              Restore
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
