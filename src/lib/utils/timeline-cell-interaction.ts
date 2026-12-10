import { sanitizeRichTextHtml } from "@/lib/utils/sanitize-html";
import type { TimelineCell } from "@/types/domain";

export type TimelinePopupMode = "view" | "edit";

export interface TimelineCellPopupState {
  cellKey: string;
  mode: TimelinePopupMode;
}

export const DOUBLE_CLICK_DISAMBIGUATION_MS = 200;

/**
 * Enforces read-only authorization: non-editors can never open Edit Mode
 * via double-click, keyboard shortcuts, or programmatic transitions.
 */
export function resolveEffectivePopupMode(
  requestedMode: TimelinePopupMode,
  canEdit: boolean,
): TimelinePopupMode {
  if (!canEdit) return "view";
  return requestedMode;
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function plainTextToParagraphsHtml(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return trimmed
    .split(/\r?\n/)
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && idx < arr.length - 1))
    .map((line) => (line ? `<p>${escapeHtmlText(line)}</p>` : "<p><br /></p>"))
    .join("");
}

/**
 * Resolves sanitized read-only HTML for View Mode without needing a Tiptap editor instance.
 * Preserves rich formatting (headings, lists, links, emphasis, colors, highlights) and
 * cleanly formats plain manual or source comments into paragraphs. Returns "" when empty.
 */
export function resolveViewModeCommentHtml(cell: TimelineCell): string {
  if (!cell.hasComment) return "";

  if (cell.commentHtml) {
    const clean = sanitizeRichTextHtml(cell.commentHtml);
    const plainCheck = clean.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    if (plainCheck.length > 0) return clean;
  }

  if (cell.manualComment.trim()) {
    return sanitizeRichTextHtml(plainTextToParagraphsHtml(cell.manualComment));
  }

  if (cell.generatedComments.length > 0) {
    return sanitizeRichTextHtml(
      plainTextToParagraphsHtml(cell.generatedComments.join("\n")),
    );
  }

  const manualNotes = cell.entries
    .filter((e) => !e.excel && (e.notes || e.title))
    .map((e) => (e.notes ? `${e.title} — ${e.notes}` : e.title));
  if (manualNotes.length > 0) {
    return sanitizeRichTextHtml(plainTextToParagraphsHtml(manualNotes.join("\n")));
  }

  return "";
}

export interface ClickDisambiguator {
  handleClick: (
    meta: { detail: number; shiftKey: boolean },
    handlers: {
      onView: () => void;
      onEdit: () => void;
      onRangeSelect?: () => void;
    },
  ) => void;
  handleDoubleClick: (onEdit: () => void) => void;
  cancel: () => void;
}

/**
 * Coordinates single-click (View Mode) vs double-click (Edit Mode) on grid cells
 * without flashing View Mode when double-clicking.
 * - Keyboard Enter (detail === 0) triggers View Mode immediately with 0ms delay.
 * - Shift+Click triggers range selection immediately with 0ms delay.
 * - Double click (detail >= 2 or onDoubleClick) cancels pending View Mode timer immediately.
 */
export function createClickDisambiguator(
  delayMs = DOUBLE_CLICK_DISAMBIGUATION_MS,
): ClickDisambiguator {
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  return {
    cancel,
    handleClick(meta, handlers) {
      if (meta.shiftKey && handlers.onRangeSelect) {
        cancel();
        handlers.onRangeSelect();
        return;
      }

      // Keyboard activation (Enter / Space on a focused <button>) reports detail === 0
      if (meta.detail === 0) {
        cancel();
        handlers.onView();
        return;
      }

      // Second+ click of a rapid sequence: let handleDoubleClick take over without scheduling View
      if (meta.detail >= 2) {
        cancel();
        return;
      }

      cancel();
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        handlers.onView();
      }, delayMs);
    },
    handleDoubleClick(onEdit) {
      cancel();
      onEdit();
    },
  };
}
