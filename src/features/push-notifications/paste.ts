import {
  FIELDS,
  LABELS,
  METRICS,
  VISIBLE_FIELDS,
  type Field,
  type ReportRow,
} from "./model";
import { parseCount, parseSentAt } from "./source-values";

export type PasteField = Field | "no" | "";
type Mapping = PasteField[];

export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  const source = text.replace(/^\uFEFF/, "");
  const pushCell = () => {
    row.push(value);
    value = "";
    closed = false;
  };
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        value += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        value += char;
      }
    } else if (char === "\t") {
      pushCell();
    } else if (char === "\r" || char === "\n") {
      pushCell();
      rows.push(row);
      row = [];
      if (char === "\r" && source[index + 1] === "\n") index++;
    } else if (char === '"' && !value && !closed) {
      quoted = true;
    } else if (closed) {
      throw new Error("A quoted cell has text after its closing quote.");
    } else {
      value += char;
    }
  }
  if (quoted) throw new Error("A quoted cell is missing its closing quote.");
  pushCell();
  rows.push(row);
  while (rows.length && rows.at(-1)?.every((cell) => !cell.trim())) rows.pop();
  return rows;
}

const normalize = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const HEADER_FIELDS = new Map<string, Field | "no">([
  ...Object.entries(LABELS).map(
    ([field, label]) => [normalize(label), field] as [string, Field | "no"],
  ),
  ["date", "sentAt"],
  ["datetime", "sentAt"],
  ["ctr", "sourceCtr"],
]);
const FULL_FORMATS = new Map<number, Mapping>([
  [8, [...VISIBLE_FIELDS]],
  [9, ["no", ...VISIBLE_FIELDS]],
  [10, [...FIELDS]],
  [11, ["no", ...FIELDS]],
]);

export function planPaste(matrix: string[][], target?: readonly Field[]) {
  const width = matrix.reduce((max, row) => Math.max(max, row.length), 0);
  const first = matrix[0] ?? [];
  const headers = first.map(
    (value) => HEADER_FIELDS.get(normalize(value)) ?? "",
  );
  const full = FULL_FORMATS.get(width);
  const recognized = headers.filter(Boolean).length;
  const plausibleHeader =
    recognized >= 2 || (recognized === 1 && width === 1 && matrix.length > 1);
  if (
    plausibleHeader &&
    full &&
    headers.length === width &&
    headers.every(
      (field, index) =>
        field === full[index] ||
        (!field &&
          !first[index]?.trim() &&
          ["sentAt", "status"].includes(full[index] ?? "")),
    )
  ) {
    full.forEach((field, index) => {
      headers[index] = field;
    });
  }

  const rows = plausibleHeader ? matrix.slice(1) : matrix;
  if (!rows.length)
    return {
      rows,
      mapping: [],
      hasHeader: plausibleHeader,
      headers: first,
      needsMapping: false,
    };
  if (target) {
    const positional = Array.from(
      { length: width },
      (_, index) => target[index] ?? "",
    );
    const matches =
      !plausibleHeader ||
      headers.every((field, index) => field === positional[index]);
    return {
      rows,
      mapping: positional,
      hasHeader: plausibleHeader,
      headers: first,
      needsMapping: width > target.length || !matches,
    };
  }
  if (plausibleHeader) {
    const mapping = Array.from(
      { length: width },
      (_, index) => headers[index] ?? "",
    );
    const needsMapping =
      mapping.includes("") || new Set(mapping).size !== mapping.length;
    return { rows, mapping, hasHeader: true, headers: first, needsMapping };
  }
  if (width === 1)
    return {
      rows,
      mapping: ["name"] as Mapping,
      hasHeader: false,
      headers: first,
      needsMapping: false,
    };
  const mapping = full ?? Array.from({ length: width }, () => "" as const);
  const numberIndex = mapping.indexOf("no");
  const dateIndex = mapping.indexOf("sentAt");
  const nameIndex = mapping.indexOf("name");
  const next = mapping[nameIndex + 1];
  const wrongShape =
    full &&
    rows.some((row) => {
      const number = row[numberIndex]?.trim();
      const date = row[dateIndex]?.trim();
      const name = row[nameIndex]?.trim();
      const following = row[nameIndex + 1]?.trim();
      if (number && parseCount(number) === null) return true;
      if (date && parseCount(date) !== null && !parseSentAt(date)) return true;
      if (
        numberIndex === -1 &&
        name &&
        parseCount(name) !== null &&
        following
      ) {
        if (
          next === "sentAt"
            ? !parseSentAt(following)
            : parseCount(following) === null
        )
          return true;
      }
      return METRICS.some((metric) => {
        const value = row[mapping.indexOf(metric)]?.trim() ?? "";
        return (
          /^sent$/i.test(value) ||
          (/[-/:]/.test(value) && parseSentAt(value) !== null)
        );
      });
    });
  return {
    rows,
    mapping,
    hasHeader: false,
    headers: first,
    needsMapping: !full || Boolean(wrongShape),
  };
}

export function applyPaste(
  rows: ReportRow[],
  matrix: string[][],
  mapping: readonly PasteField[],
  start: number,
  createId: () => string,
) {
  const result = [...rows];
  let overwritten = false;
  matrix.forEach((values, offset) => {
    const index = start + offset;
    const existing = result[index];
    const cells = { ...existing?.cells };
    values.forEach((value, column) => {
      const field = mapping[column];
      if (!field || field === "no") return;
      if (cells[field]?.trim() && cells[field] !== value) overwritten = true;
      cells[field] = value;
    });
    result[index] = { id: existing?.id ?? createId(), cells };
  });
  return { rows: result, overwritten };
}

export function tsvCell(value: string | number | bigint) {
  const text = String(value);
  // Keep formula-like names as text when copied into spreadsheets.
  const safe =
    typeof value === "string" && /^\s*[=+\-@]/.test(text) ? "'" + text : text;
  return /["\t\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}
