import DOMPurify from "dompurify";
import type { KlaarinTask, RichTextJson } from "@/types/domain";

const ALLOWED_TAGS = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "h1",
  "h2",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "a",
  "span",
  "mark",
  "blockquote",
];

const ALLOWED_ATTR = ["href", "target", "rel", "style", "data-color"];

/**
 * Sanitizes rich text HTML before rendering in hover popovers or drawers.
 */
export function sanitizeRichTextHtml(dirtyHtml: string): string {
  if (!dirtyHtml) return "";
  if (typeof window !== "undefined") {
    return DOMPurify.sanitize(dirtyHtml, {
      ALLOWED_TAGS,
      ALLOWED_ATTR,
      ALLOW_DATA_ATTR: false,
    });
  }
  return dirtyHtml
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/\son\w+="[^"]*"/gi, "");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Builds default rich-text content directly from verbatim Klaarin task titles
 * (strictly without AI summarization or rewriting).
 */
export function buildDefaultCommentFromTasks(tasks: KlaarinTask[]): {
  json: RichTextJson;
  html: string;
  plainText: string;
} {
  if (tasks.length === 0) {
    return {
      json: { type: "doc", content: [{ type: "paragraph" }] },
      html: "<p></p>",
      plainText: "",
    };
  }

  const lines = tasks.map((t, idx) => `${idx + 1}. ${t.title}`);
  return {
    json: {
      type: "doc",
      content: lines.map((line) => ({
        type: "paragraph",
        content: [{ type: "text", text: line }],
      })),
    },
    html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join(""),
    plainText: lines.join("\n"),
  };
}
