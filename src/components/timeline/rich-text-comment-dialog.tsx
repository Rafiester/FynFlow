"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { formatMonthLabel } from "@/lib/utils/date";
import {

  sanitizeRichTextHtml,
} from "@/lib/utils/sanitize-html";
import { plainDocument } from "@/features/excel/parser-boundary";
import {
  NO_COLOR_OVERRIDE,
  TIMELINE_COLOR_PALETTE,
  resolveTimelineDisplayColor,
} from "@/lib/utils/timeline-colors";
import type { RichTextJson, TimelineCell } from "@/types/domain";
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
  RichTextEditorField,
  usePmRichTextEditor,
} from "@/components/timeline/rich-text-editor";

export interface EditTimelineDialogProps {
  cell: TimelineCell | null;
  projectName: string;
  rowName: string;
  readOnly?: boolean;
  onClose: () => void;
}

type RestoreScope = "count" | "comment" | "all";

export default function EditTimelineDialog({
  cell,
  projectName,
  rowName,
  readOnly = false,
  onClose,
}: EditTimelineDialogProps) {
  return (
    <Dialog open={cell !== null} onOpenChange={(open) => !open && onClose()}>
      {cell ? (
        <EditTimelineInner
          key={cell.cellKey}
          cell={cell}
          projectName={projectName}
          rowName={rowName}
          readOnly={readOnly}
          onClose={onClose}
        />
      ) : null}
    </Dialog>
  );
}

function EditTimelineInner({
  cell,
  projectName,
  rowName,
  readOnly,
  onClose,
}: {
  cell: TimelineCell;
  projectName: string;
  rowName: string;
  readOnly: boolean;
  onClose: () => void;
}) {
  const {
    saveTimelineCellEdit,
    restoreCountOverride,
    restoreOriginalComment,
    resetManualOverride,
  } = useReportingStore();

  const sourceDocument = useMemo(
    () => plainDocument(cell.generatedComments.join("\n")),
    [cell.generatedComments]
  );

  const initialContent = useMemo(() => {
    if (cell.commentJson) return cell.commentJson;
    if (cell.manualComment) {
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

  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [restoreScope, setRestoreScope] = useState<RestoreScope | null>(null);

  const countDirty = countValue !== cell.finalCount;
  const lockDirty = protectChanges !== cell.isLocked;
  const colorDirty = cellColor !== cell.cellColor;
  const isDirty = countDirty || lockDirty || colorDirty || commentDirty;

  const editor = usePmRichTextEditor({
    initialContent,
    editable: !readOnly,
    ariaLabel: "Timeline comment rich text editor",
    editorClassName: "min-h-[168px] max-h-[200px]",
    onUpdate: () => {
      setCommentDirty(true);
    },
  });

  const handleSave = useCallback(() => {
    if (readOnly || !editor) return;

    const normalizedCount = countValue === cell.finalCount ? cell.finalCount : Math.max(0, Math.min(999, Math.round(countValue)));
    const overriddenCount =
      cell.hasManualOverride || normalizedCount !== cell.baseCount
        ? normalizedCount === cell.baseCount
          ? null
          : normalizedCount
        : null;

    saveTimelineCellEdit({
      projectId: cell.projectId,
      rowId: cell.rowId,
      year: cell.year,
      month: cell.month,
      week: cell.week,
      overriddenCount,
      isLocked: protectChanges,
      ...(colorDirty ? { cellColor } : {}),
      comment: commentDirty
        ? {
            plainText: editor.getText({ blockSeparator: "\n" }).trim(),
            commentJson: editor.getJSON() as RichTextJson,
            commentHtml: sanitizeRichTextHtml(editor.getHTML()),
            sourceSnapshot: cell.generatedComments.join("\n"),
          }
        : undefined,
    });

    setCommentDirty(false);
    onClose();
  }, [
    editor,
    countValue,
    cell,
    protectChanges,
    colorDirty,
    cellColor,
    commentDirty,
    saveTimelineCellEdit,
    onClose,
    readOnly,
  ]);

  const requestClose = useCallback(() => {
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  }, [isDirty, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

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

  return (
    <>
      <DialogContent
        className="w-[calc(100vw-2rem)] max-w-[660px] rounded-[10px] border border-border bg-surface p-0 shadow-md"
        onEscapeKeyDown={(e) => {
          if (isDirty) {
            e.preventDefault();
            setConfirmDiscardOpen(true);
          }
        }}
        onInteractOutside={(e) => {
          if (isDirty) {
            e.preventDefault();
            setConfirmDiscardOpen(true);
          }
        }}
      >
        {/* Compact Header */}
        <DialogHeader className="mb-0 border-b border-border px-4 py-3 pr-10">
          <DialogTitle className="text-sm font-semibold">
            Edit Timeline
          </DialogTitle>
          <DialogDescription className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
            <span className="font-medium text-foreground">{projectName}</span>
            <span>/</span>
            <span>{rowName}</span>
            <span>·</span>
            <span>
              {monthLabel} W{cell.week}
            </span>
            <span className="tabular-nums-mono">({cell.dateRangeLabel})</span>
          </DialogDescription>
        </DialogHeader>

        {/* Compact Form Body */}
        <div className="px-4 py-3 space-y-3">
          {/* Activity Count & Protect Manual Changes Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/25 px-3 py-2">
            <div className="flex items-center gap-2.5">
              <label
                htmlFor="edit-timeline-count"
                className="text-xs font-medium text-foreground"
              >
                Activity Count
              </label>
              <div className="inline-flex items-center rounded-md border border-border bg-surface">
                <button
                  type="button"
                  aria-label="Decrease activity count"
                  disabled={countValue <= 0}
                  onClick={() => setCountValue((v) => Math.max(0, v - 1))}
                  className="inline-flex h-7 w-7 items-center justify-center border-r border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border"
                >
                  <Minus className="h-3 w-3" aria-hidden="true" />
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
                    setCountValue(Math.max(0, Math.min(999, Math.round(parsed))));
                  }}
                  className="h-7 w-12 bg-transparent text-center text-xs font-semibold tabular-nums-mono text-foreground focus:outline-none"
                />
                <button
                  type="button"
                  aria-label="Increase activity count"
                  disabled={countValue >= 999}
                  onClick={() => setCountValue((v) => Math.min(999, v + 1))}
                  className="inline-flex h-7 w-7 items-center justify-center border-l border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <span className="text-[11px] text-muted-foreground tabular-nums-mono">
                Source: {cell.baseCount}
              </span>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <span>Protect Manual Changes</span>
              <Switch
                checked={protectChanges}
                onCheckedChange={setProtectChanges}
                aria-label="Protect Manual Changes"
              />
            </label>
          </div>

          {/* Cell Color Palette */}
          {!readOnly ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/25 px-3 py-2">
              <span className="text-xs font-medium text-foreground">Cell Color</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {TIMELINE_COLOR_PALETTE.map((swatch) => {
                  const active = resolveTimelineDisplayColor(cellColor)?.id === swatch.id;
                  return (
                    <button
                      key={swatch.id}
                      type="button"
                      aria-label={`Color ${swatch.label}`}
                      aria-pressed={active}
                      title={swatch.label}
                      onClick={() => setCellColor(swatch.lightBg)}
                      style={{ backgroundColor: swatch.lightBg }}
                      className={`h-5 w-5 cursor-pointer rounded border border-border ${active ? "ring-2 ring-foreground" : ""}`}
                    />
                  );
                })}
                <button
                  type="button"
                  onClick={() => setCellColor(NO_COLOR_OVERRIDE)}
                  className="cursor-pointer rounded border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  No Color
                </button>
              </div>
            </div>
          ) : null}

          {/* Rich Text Comment Toolbar + Editor */}
          <RichTextEditorField editor={editor} readOnly={readOnly} />

          {/* Collapsible Source Information (collapsed by default) */}
          <div className="rounded-md border border-border">
            <button
              type="button"
              aria-expanded={sourceOpen}
              onClick={() => setSourceOpen((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-muted/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border rounded-md"
            >
              <span className="inline-flex items-center gap-1.5">
                {sourceOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                )}
                Source Information
              </span>
              <span className="text-[11px] font-normal text-muted-foreground tabular-nums-mono">
                Source count: {cell.baseCount} · {cell.linkedTasks.length} Klaarin ·{" "}
                {historicalEntries.length} Excel · {manualEntries.length} Manual
              </span>
            </button>

            {sourceOpen ? (
              <div
                data-lenis-prevent
                className="max-h-40 overflow-y-auto border-t border-border bg-muted/20 px-3 py-2.5 space-y-2 text-[11px]"
              >
                {cell.linkedTasks.length > 0 ? (
                  <div className="space-y-1">
                    <div className="font-semibold text-muted-foreground">
                      Original Klaarin Tasks
                    </div>
                    <ul className="space-y-1">
                      {cell.linkedTasks.map((t) => (
                        <li
                          key={t.id}
                          className="flex items-start justify-between gap-2 text-foreground"
                        >
                          <span className="break-words">
                            <span className="tabular-nums-mono font-medium mr-1.5">
                              {t.klaarinTaskId}
                            </span>
                            {t.title}
                          </span>
                          <span className="shrink-0 capitalize text-muted-foreground">
                            {t.status.replace("_", " ")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {historicalEntries.length > 0 ? (
                  <div className="space-y-1">
                    <div className="font-semibold text-muted-foreground">
                      Historical Excel Activities
                    </div>
                    <ul className="space-y-1 text-foreground">
                      {historicalEntries.map((e) => (
                        <li key={e.id} className="break-words">
                          • {e.title}
                          {e.notes ? (
                            <span className="text-muted-foreground">
                              {" "}
                              — {e.notes}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {manualEntries.length > 0 ? (
                  <div className="space-y-1">
                    <div className="font-semibold text-muted-foreground">
                      Manual Activities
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
                    No underlying source tasks or historical records in this
                    weekly bucket.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="mt-0 flex-wrap justify-between border-t border-border px-4 py-2.5">
          <div>
            {!readOnly && hasAnyManualData ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="xs">
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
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
          <div className="flex items-center gap-2">
            {readOnly ? (
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Close
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" size="sm" onClick={requestClose}>
                  Cancel
                </Button>
                <Button type="button" size="sm" onClick={handleSave}>
                  Save Changes
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>

      {/* Unsaved Changes Confirmation */}
      <Dialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Discard Unsaved Changes?</DialogTitle>
            <DialogDescription>
              You have unsaved edits in this timeline cell. Closing now will
              discard your changes.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmDiscardOpen(false)}
            >
              Keep Editing
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmDiscardOpen(false);
                onClose();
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
                : "Discard all manual count, comment, and lock overrides on this cell and restore original source data?"}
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
