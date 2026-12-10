import type { WeekBucketNumber } from "@/types/domain";

export interface ExcelComment {
  format: "note" | "threaded";
  body: string;
  id?: string;
  parentId?: string;
  author?: string;
  personId?: string;
  timestamp?: string;
  compatibilityNote?: boolean;
}

export interface ExcelPeriod {
  year: number;
  month: number;
  week: WeekBucketNumber;
}

export interface ExcelPosition extends ExcelPeriod {
  address: string;
  count: number | null;
  raw: string | number | null;
  fill: string | null;
  comments: ExcelComment[];
  originalComments?: ExcelComment[];
}

export interface ExcelActivity {
  row: number;
  project: string;
  group: string | null;
  label: string;
  name: string;
  status: string;
  notes: string;
  cells: ExcelPosition[];
}

export interface ParsedTimeline {
  fileName: string;
  fingerprint: string;
  worksheet: string;
  periods: ExcelPeriod[];
  projects: string[];
  groups: { project: string; name: string; row: number }[];
  activities: ExcelActivity[];
  warnings: string[];
  errors: string[];
}

export function hierarchyName(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export function activityName(label: string) {
  const clean = label
    .trim()
    .replace(/^[-–—•]\s+/, "")
    .trim();
  return /^addit(?:ional|onal) requests?$/i.test(clean)
    ? "Additional Request"
    : clean;
}

export function sourceCounts(book: ParsedTimeline) {
  const cells = book.activities.flatMap((row) => row.cells);
  return {
    projects: book.projects.length,
    groups: book.groups.length,
    activities: book.activities.length,
    months: new Set(book.periods.map((p) => p.year * 12 + p.month)).size,
    weeks: book.periods.length,
    numeric: cells.filter((c) => c.count !== null).length,
    text: cells.filter((c) => c.count === null && typeof c.raw === "string")
      .length,
    commentOnly: cells.filter((c) => c.raw === null && c.comments.length)
      .length,
    colorOnly: cells.filter((c) => c.raw === null && !c.comments.length).length,
    positions: cells.length,
    comments: cells.reduce((n, c) => n + c.comments.length, 0),
    notes: book.activities.filter((r) => r.notes.trim()).length,
    emptyActivities: book.activities.filter((r) => !r.cells.length).length,
  };
}

export function isNumericCellText(value: string) {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim());
}

export function commentLines(cell: ExcelPosition) {
  const bodies = cell.comments.map((c) => c.body);
  if (
    typeof cell.raw === "string" &&
    !isNumericCellText(cell.raw) &&
    !bodies.some((b) => b.trim() === String(cell.raw).trim())
  )
    bodies.unshift(cell.raw);
  return bodies;
}
export function plainDocument(text: string) {
  return {
    type: "doc",
    content: text.split(/\r\n|\n|\r/).map((line) => ({
      type: "paragraph",
      content: line ? [{ type: "text", text: line }] : [],
    })),
  };
}
