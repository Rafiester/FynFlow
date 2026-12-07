import type { RichTextJson, TimelineCell, TimelineRow } from "@/types/domain";

interface TiptapNode {
  type?: string;
  text?: string;
  content?: TiptapNode[];
  attrs?: Record<string, unknown>;
}

function extractInlineText(node: TiptapNode): string {
  if (node.type === "hardBreak") return "\n";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(extractInlineText).join("");
}

function renderBlockNodes(nodes: TiptapNode[], indent = ""): string[] {
  const blocks: string[] = [];

  for (const node of nodes) {
    const type = node.type ?? "";

    if (type === "paragraph" || type === "heading") {
      const text = extractInlineText(node).trimEnd();
      blocks.push(text ? `${indent}${text}` : "");
      continue;
    }

    if (type === "blockquote") {
      const inner = Array.isArray(node.content)
        ? renderBlockNodes(node.content, `${indent}> `)
        : [];
      if (inner.length > 0) blocks.push(inner.join("\n"));
      continue;
    }

    if (type === "bulletList") {
      const items = Array.isArray(node.content) ? node.content : [];
      const lines: string[] = [];
      for (const item of items) {
        const itemContent = Array.isArray(item.content) ? item.content : [];
        const rendered = renderBlockNodes(itemContent, "");
        const first = rendered[0] ?? "";
        const rest = rendered.slice(1).map((l) => `${indent}  ${l}`);
        lines.push(`${indent}• ${first}`);
        if (rest.length > 0) lines.push(...rest);
      }
      if (lines.length > 0) blocks.push(lines.join("\n"));
      continue;
    }

    if (type === "orderedList") {
      const startAttr =
        typeof node.attrs?.start === "number" ? node.attrs.start : 1;
      const items = Array.isArray(node.content) ? node.content : [];
      const lines: string[] = [];
      items.forEach((item, idx) => {
        const itemContent = Array.isArray(item.content) ? item.content : [];
        const rendered = renderBlockNodes(itemContent, "");
        const first = rendered[0] ?? "";
        const rest = rendered.slice(1).map((l) => `${indent}   ${l}`);
        lines.push(`${indent}${startAttr + idx}. ${first}`);
        if (rest.length > 0) lines.push(...rest);
      });
      if (lines.length > 0) blocks.push(lines.join("\n"));
      continue;
    }

    if (Array.isArray(node.content)) {
      const nested = renderBlockNodes(node.content, indent);
      if (nested.length > 0) blocks.push(nested.join("\n"));
    } else if (typeof node.text === "string") {
      blocks.push(`${indent}${node.text}`);
    }
  }

  return blocks;
}

/**
 * Converts structured Tiptap JSON into clean, readable plain text for Excel cell
 * notes and the Activity Details worksheet, preserving paragraphs, bullet lists,
 * numbered lists, line breaks, and Unicode characters.
 */
export function richTextJsonToPlainText(json: RichTextJson | null | undefined): string {
  if (!json || typeof json !== "object") return "";
  const root = json as TiptapNode;
  if (!Array.isArray(root.content)) return "";

  const blocks = renderBlockNodes(root.content);
  // Collapse runs of more than 2 consecutive blank lines and trim outer whitespace
  return blocks
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Strips any accidental markup if only plain text / legacy string is present.
 */
function normalizePlainText(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Resolves readable plain-text notes for an activity row from its structured
 * rich-text JSON or plain-text fallback, treating whitespace-only content as empty.
 */
export function getActivityRowNotesPlainText(
  row: Pick<TimelineRow, "notes" | "notesJson">
): string {
  const fromJson = richTextJsonToPlainText(row.notesJson);
  if (fromJson) return fromJson;
  return row.notes ? normalizePlainText(row.notes) : "";
}

/**
 * Resolves the final displayed plain-text reporting comment for a single weekly
 * TimelineCell (used for both Excel cell notes and Activity Details rows).
 */
export function formatCellCommentPlainText(cell: TimelineCell): string {
  const sections: string[] = [];

  if (cell.hasCommentOverride) {
    const richPlain = richTextJsonToPlainText(cell.commentJson);
    const custom = richPlain || normalizePlainText(cell.manualComment);
    if (custom) {
      sections.push(custom);
    }
  } else {
    if (cell.manualComment.trim()) {
      sections.push(normalizePlainText(cell.manualComment));
    }

    if (cell.generatedComments.length > 0) {
      sections.push(cell.generatedComments.join("\n"));
    }
  }

  const historicalEntries = cell.entries.filter((e) => e.source === "excel" && !e.excel);
  if (historicalEntries.length > 0) {
    const lines = historicalEntries.map((e) =>
      e.notes ? `• ${e.title} — ${e.notes}` : `• ${e.title}`
    );
    sections.push(lines.join("\n"));
  }

  const manualEntries = cell.entries.filter((e) => e.source === "manual");
  if (manualEntries.length > 0) {
    const lines = manualEntries.map((e) =>
      e.notes ? `• ${e.title} — ${e.notes}` : `• ${e.title}`
    );
    sections.push(lines.join("\n"));
  }

  return sections.join("\n\n").trim();
}

/**
 * Combines weekly comments within a month into a readable W1–W4 labeled block
 * for Monthly view Excel cell notes.
 */
export function formatMonthlyCellCommentPlainText(
  weeklyCells: TimelineCell[]
): string {
  const parts: string[] = [];
  for (const cell of weeklyCells) {
    const text = formatCellCommentPlainText(cell);
    if (text) {
      parts.push(`W${cell.week}:\n${text}`);
    }
  }
  return parts.join("\n\n").trim();
}
