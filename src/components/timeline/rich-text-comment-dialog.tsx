"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  ChevronRight,
  Eraser,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Palette,
  Plus,
  Redo2,
  RotateCcw,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
  Unlink,
} from "lucide-react";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { formatMonthLabel } from "@/lib/utils/date";
import {
  buildDefaultCommentFromTasks,
  sanitizeRichTextHtml,
} from "@/lib/utils/sanitize-html";
import { cn } from "@/lib/utils/cn";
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
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";

export interface EditTimelineDialogProps {
  cell: TimelineCell | null;
  projectName: string;
  rowName: string;
  readOnly?: boolean;
  onClose: () => void;
}

type RestoreScope = "count" | "comment" | "all";

const TEXT_COLORS = [
  { label: "Default", value: "" },
  { label: "Zinc", value: "#18181B" },
  { label: "Blue", value: "#2563EB" },
  { label: "Green", value: "#16A34A" },
  { label: "Amber", value: "#D97706" },
  { label: "Red", value: "#DC2626" },
];

const HIGHLIGHT_COLORS = [
  { label: "None", value: "" },
  { label: "Yellow", value: "#FEF08A" },
  { label: "Green", value: "#BBF7D0" },
  { label: "Blue", value: "#BFDBFE" },
  { label: "Amber", value: "#FDE68A" },
];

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

function ToolbarButton({
  active = false,
  disabled = false,
  label,
  onClick,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded text-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border disabled:opacity-40 cursor-pointer",
            active
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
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

  const defaultFromTasks = useMemo(
    () => buildDefaultCommentFromTasks(cell.linkedTasks),
    [cell.linkedTasks]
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
    return defaultFromTasks.json;
  }, [cell.commentJson, cell.manualComment, defaultFromTasks.json]);

  const [countValue, setCountValue] = useState<number>(cell.finalCount);
  const [protectChanges, setProtectChanges] = useState<boolean>(cell.isLocked);
  const [commentDirty, setCommentDirty] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);

  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [restoreScope, setRestoreScope] = useState<RestoreScope | null>(null);
  const [linkPromptOpen, setLinkPromptOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showHighlightMenu, setShowHighlightMenu] = useState(false);

  const countDirty = countValue !== cell.finalCount;
  const lockDirty = protectChanges !== cell.isLocked;
  const isDirty = countDirty || lockDirty || commentDirty;

  const editor = useEditor({
    immediatelyRender: false,
    editable: !readOnly,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Underline,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({
        types: ["heading", "paragraph"],
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          rel: "noopener noreferrer nofollow",
          target: "_blank",
        },
      }),
    ],
    content: initialContent,
    editorProps: {
      attributes: {
        class:
          "tiptap-editor min-h-[168px] max-h-[200px] overflow-y-auto px-3 py-2 text-xs leading-relaxed text-foreground focus:outline-none",
        "aria-label": "Timeline comment rich text editor",
        "data-lenis-prevent": "true",
      },
    },
    onUpdate: () => {
      setCommentDirty(true);
    },
  });

  const handleSave = useCallback(() => {
    if (readOnly || !editor) return;

    const normalizedCount = Math.max(0, Math.min(999, Math.round(countValue)));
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

  const applyLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      const normalized =
        trimmed.startsWith("http://") || trimmed.startsWith("https://")
          ? trimmed
          : `https://${trimmed}`;
      editor
        .chain()
        .focus()
        .extendMarkRange("link")
        .setLink({ href: normalized })
        .run();
    }
    setLinkUrl("");
    setLinkPromptOpen(false);
  };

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
      editor?.commands.setContent(defaultFromTasks.json);
      setCommentDirty(false);
    }

    if (restoreScope === "all") {
      resetManualOverride(cell.cellKey);
      setProtectChanges(false);
    }

    setRestoreScope(null);
  };

  const monthLabel = formatMonthLabel(cell.year, cell.month, "long");
  const historicalEntries = cell.entries.filter((e) => e.source === "excel");
  const manualEntries = cell.entries.filter((e) => e.source === "manual");
  const canRestoreCount = cell.hasManualOverride || countValue !== cell.baseCount;
  const canRestoreComment = cell.hasCommentOverride || commentDirty;
  const hasAnyManualData =
    canRestoreCount || canRestoreComment || cell.isLocked || Boolean(cell.manualComment);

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

          {/* Rich Text Comment Toolbar + Editor */}
          <div className="space-y-1.5">
            <div
              role="toolbar"
              aria-label="Rich text formatting"
              className="flex flex-wrap items-center gap-0.5 rounded-md border border-border bg-muted/35 p-1"
            >
              <ToolbarButton
                label="Bold (Ctrl/Cmd+B)"
                active={editor?.isActive("bold")}
                onClick={() => editor?.chain().focus().toggleBold().run()}
              >
                <Bold className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Italic (Ctrl/Cmd+I)"
                active={editor?.isActive("italic")}
                onClick={() => editor?.chain().focus().toggleItalic().run()}
              >
                <Italic className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Underline (Ctrl/Cmd+U)"
                active={editor?.isActive("underline")}
                onClick={() => editor?.chain().focus().toggleUnderline().run()}
              >
                <UnderlineIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Strikethrough"
                active={editor?.isActive("strike")}
                onClick={() => editor?.chain().focus().toggleStrike().run()}
              >
                <Strikethrough className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>

              <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

              <ToolbarButton
                label="Heading 2"
                active={editor?.isActive("heading", { level: 2 })}
                onClick={() =>
                  editor?.chain().focus().toggleHeading({ level: 2 }).run()
                }
              >
                <Heading2 className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Heading 3"
                active={editor?.isActive("heading", { level: 3 })}
                onClick={() =>
                  editor?.chain().focus().toggleHeading({ level: 3 }).run()
                }
              >
                <Heading3 className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>

              <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

              <ToolbarButton
                label="Bullet List"
                active={editor?.isActive("bulletList")}
                onClick={() => editor?.chain().focus().toggleBulletList().run()}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Numbered List"
                active={editor?.isActive("orderedList")}
                onClick={() => editor?.chain().focus().toggleOrderedList().run()}
              >
                <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>

              <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

              <ToolbarButton
                label="Align Left"
                active={editor?.isActive({ textAlign: "left" })}
                onClick={() =>
                  editor?.chain().focus().setTextAlign("left").run()
                }
              >
                <AlignLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Align Center"
                active={editor?.isActive({ textAlign: "center" })}
                onClick={() =>
                  editor?.chain().focus().setTextAlign("center").run()
                }
              >
                <AlignCenter className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Align Right"
                active={editor?.isActive({ textAlign: "right" })}
                onClick={() =>
                  editor?.chain().focus().setTextAlign("right").run()
                }
              >
                <AlignRight className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>

              <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

              <div className="relative">
                <ToolbarButton
                  label="Text Color"
                  active={showColorMenu}
                  onClick={() => {
                    setShowColorMenu((v) => !v);
                    setShowHighlightMenu(false);
                  }}
                >
                  <Palette className="h-3.5 w-3.5" aria-hidden="true" />
                </ToolbarButton>
                {showColorMenu ? (
                  <div className="absolute left-0 top-8 z-30 flex items-center gap-1 rounded-md border border-border bg-surface p-1.5 shadow-sm">
                    {TEXT_COLORS.map((c) => (
                      <button
                        key={c.label}
                        type="button"
                        title={c.label}
                        aria-label={`Set text color ${c.label}`}
                        onClick={() => {
                          if (!c.value) {
                            editor?.chain().focus().unsetColor().run();
                          } else {
                            editor?.chain().focus().setColor(c.value).run();
                          }
                          setShowColorMenu(false);
                        }}
                        className="h-5 w-5 rounded border border-border cursor-pointer"
                        style={{
                          backgroundColor: c.value || "var(--surface)",
                        }}
                      />
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="relative">
                <ToolbarButton
                  label="Highlight Text"
                  active={editor?.isActive("highlight") || showHighlightMenu}
                  onClick={() => {
                    setShowHighlightMenu((v) => !v);
                    setShowColorMenu(false);
                  }}
                >
                  <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
                </ToolbarButton>
                {showHighlightMenu ? (
                  <div className="absolute left-0 top-8 z-30 flex items-center gap-1 rounded-md border border-border bg-surface p-1.5 shadow-sm">
                    {HIGHLIGHT_COLORS.map((c) => (
                      <button
                        key={c.label}
                        type="button"
                        title={c.label}
                        aria-label={`Set highlight ${c.label}`}
                        onClick={() => {
                          if (!c.value) {
                            editor?.chain().focus().unsetHighlight().run();
                          } else {
                            editor
                              ?.chain()
                              .focus()
                              .toggleHighlight({ color: c.value })
                              .run();
                          }
                          setShowHighlightMenu(false);
                        }}
                        className="h-5 w-5 rounded border border-border cursor-pointer"
                        style={{
                          backgroundColor: c.value || "var(--surface)",
                        }}
                      />
                    ))}
                  </div>
                ) : null}
              </div>

              <ToolbarButton
                label="Insert or Edit Link"
                active={editor?.isActive("link") || linkPromptOpen}
                onClick={() => {
                  const prev = editor?.getAttributes("link").href as
                    | string
                    | undefined;
                  setLinkUrl(prev ?? "");
                  setLinkPromptOpen((v) => !v);
                }}
              >
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>

              {editor?.isActive("link") ? (
                <ToolbarButton
                  label="Remove Link"
                  onClick={() =>
                    editor
                      ?.chain()
                      .focus()
                      .extendMarkRange("link")
                      .unsetLink()
                      .run()
                  }
                >
                  <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                </ToolbarButton>
              ) : null}

              <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

              <ToolbarButton
                label="Clear Formatting"
                onClick={() =>
                  editor?.chain().focus().unsetAllMarks().clearNodes().run()
                }
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Undo (Ctrl/Cmd+Z)"
                disabled={!editor?.can().undo()}
                onClick={() => editor?.chain().focus().undo().run()}
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton
                label="Redo (Ctrl/Cmd+Shift+Z)"
                disabled={!editor?.can().redo()}
                onClick={() => editor?.chain().focus().redo().run()}
              >
                <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
              </ToolbarButton>
            </div>

            {linkPromptOpen ? (
              <form
                onSubmit={applyLink}
                className="flex items-center gap-2 rounded-md border border-border bg-muted/30 p-1.5"
              >
                <Input
                  type="url"
                  aria-label="Hyperlink URL"
                  placeholder="https://…"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  className="h-7 flex-1"
                />
                <Button type="submit" size="xs">
                  Apply
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setLinkPromptOpen(false)}
                >
                  Cancel
                </Button>
              </form>
            ) : null}

            {/* Subtle accessible focus ring on editor */}
            <div className="rounded-md border border-border bg-surface transition-colors focus-within:border-foreground/35 focus-within:ring-1 focus-within:ring-border">
              <EditorContent editor={editor} />
            </div>
          </div>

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
