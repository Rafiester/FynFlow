import { MAX_TIMELINE_MONTHS } from "@/lib/utils/date";
import { z } from "zod";
import { createHash } from "node:crypto";
import { child, elements, readPackage, runs } from "./ooxml-package";
import {
  activityName,
  isNumericCellText,
  type ExcelComment,
  type ExcelPeriod,
  type ExcelPosition,
  type ParsedTimeline,
} from "./parser-boundary";

type Node = NonNullable<Parameters<typeof child>[0]>;
const months =
  "january february march april may june july august september october november december".split(
    " ",
  );

function monthHeader(value: string | number, date1904: boolean) {
  if (typeof value === "number" || /^\d{4}-\d\d-\d\d/.test(value)) {
    const date =
      typeof value === "number"
        ? new Date(
            Date.UTC(
              date1904 ? 1904 : 1899,
              date1904 ? 0 : 11,
              date1904 ? 1 : 30,
            ) +
              value * 86400000,
          )
        : new Date(value);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
  }
  const match = /^([a-z]+)[\s-]+(\d{2}|\d{4})$/i.exec(value.trim());
  const month =
    months.findIndex(
      (m) => match && [m, m.slice(0, 3)].includes(match[1]!.toLowerCase()),
    ) + 1;
  if (!match || !month) throw Error("Unrecognized month header.");
  return {
    year: Number(match[2]) + (match[2]!.length === 2 ? 2000 : 0),
    month,
  };
}

function readValue(cell: Node | undefined, strings: string[]) {
  if (!cell) return "";
  const raw = child(cell, "v")?.text;
  if (child(cell, "f") && raw === undefined)
    throw Error(`Formula without a cached result at ${cell.attrs.r}.`);
  switch (cell.attrs.t) {
    case "s": {
      const value = strings[Number(raw)];
      if (value === undefined) throw Error("Invalid shared string reference.");
      return value;
    }
    case "inlineStr":
      return runs(child(cell, "is"));
    case "str":
    case "d":
      return raw ?? "";
    case "n":
    case undefined:
      return raw ? Number(raw) : "";
    default:
      throw Error(`Unsupported cell type at ${cell.attrs.r}.`);
  }
}
function columnIndex(letters: string) {
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
}

function stylePalette(styles?: Node, theme?: Node) {
  const scheme = child(child(theme, "themeElements"), "clrScheme");
  const keys = [
    "lt1",
    "dk1",
    "lt2",
    "dk2",
    "accent1",
    "accent2",
    "accent3",
    "accent4",
    "accent5",
    "accent6",
    "hlink",
    "folHlink",
  ];
  const fills = elements(child(styles, "fills"), "fill").map((fill) => {
    const pattern = child(fill, "patternFill");
    if (pattern?.attrs.patternType !== "solid") return null;
    const color = child(pattern, "fgColor")?.attrs;
    const themeColor = child(scheme, keys[Number(color?.theme)] ?? "")
      ?.children[0]?.attrs;
    const hex = (color?.rgb ?? themeColor?.lastClr ?? themeColor?.val)?.slice(
      -6,
    );
    if (!hex || !/^[a-f\d]{6}$/i.test(hex)) return null;
    const tint = Number(color?.tint ?? 0);
    const rgb = hex.match(/../g)!.map((c) => parseInt(c, 16));
    return (
      "#" +
      rgb
        .map((c) =>
          Math.round(tint < 0 ? c * (1 + tint) : c + (255 - c) * tint)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
        .toUpperCase()
    );
  });
  return elements(child(styles, "cellXfs"), "xf").map(
    (x) => fills[Number(x.attrs.fillId)] ?? null,
  );
}

async function readComments(
  pkg: Awaited<ReturnType<typeof readPackage>>,
  part: string,
  people: Map<string | undefined, string | undefined>,
) {
  const rels = await pkg.relationships(part);
  const result = new Map<string, ExcelComment[]>();
  function add(ref: string | undefined, comment: ExcelComment) {
    if (!ref || !/^[A-Z]+[1-9]\d*$/.test(ref))
      throw Error("Comment has an invalid cell address.");
    const list = result.get(ref) ?? [];
    list.push(comment);
    result.set(ref, list);
  }
  for (const rel of rels.filter((r) => r.type === "threadedcomment")) {
    for (const n of elements(await pkg.xml(rel.part), "threadedComment")) {
      const a = n.attrs;
      add(a.ref, {
        format: "threaded",
        body: child(n, "text")?.text ?? "",
        id: a.id,
        personId: a.personId,
        author: people.get(a.personId),
        timestamp: a.dT,
        parentId: a.parentId,
      });
    }
  }
  for (const rel of rels.filter((r) => r.type === "comments")) {
    const root = await pkg.xml(rel.part);
    const authors = elements(child(root, "authors"), "author");
    for (const n of elements(child(root, "commentList"), "comment")) {
      let body = runs(child(n, "text"));
      const author = authors[Number(n.attrs.authorId)]?.text;
      if (
        /^\[threaded comment\]/i.test(body.trimStart()) &&
        /go\.microsoft\.com\/fwlink/i.test(body)
      ) {
        const threaded = result
          .get(n.attrs.ref!)
          ?.filter((c) => c.format === "threaded");
        if (threaded?.length) {
          threaded[0]!.compatibilityNote = true;
          continue;
        }
        const actual = /\nComment:\s*\n ?([\s\S]*)/i.exec(body);
        if (!actual)
          throw Error(`Unreadable compatibility note at ${n.attrs.ref}.`);
        body = actual[1]!;
      }
      add(n.attrs.ref, { format: "note", body, author, id: n.attrs["xr:uid"] });
    }
  }
  return result;
}

const exportedComment = z.object({
  format: z.enum(["note", "threaded"]),
  body: z.string(),
  id: z.string().optional(),
  parentId: z.string().optional(),
  author: z.string().optional(),
  personId: z.string().optional(),
  timestamp: z.string().optional(),
  compatibilityNote: z.boolean().optional(),
});

export async function parseTimeline(
  buffer: Buffer,
  fileName: string,
): Promise<ParsedTimeline> {
  if (!/\.xlsx$/i.test(fileName))
    throw Error("Only .xlsx workbooks are supported.");
  const pkg = await readPackage(buffer);
  const workbookPart = (await pkg.relationships("")).find(
    (r) => r.type === "officedocument",
  )?.part;
  if (!workbookPart) throw Error("Missing workbook.");
  const workbook = await pkg.xml(workbookPart);
  const rels = await pkg.relationships(workbookPart);
  const part = (type: string) =>
    pkg.xml(rels.find((r) => r.type === type)?.part);
  const strings = elements(await part("sharedstrings"), "si").map(runs);
  const styles = stylePalette(await part("styles"), await part("theme"));
  const people = new Map(
    elements(await part("person"), "person").map((n) => [
      n.attrs.id,
      n.attrs.displayName,
    ]),
  );
  const date1904 = ["1", "true"].includes(
    child(workbook, "workbookPr")?.attrs.date1904 ?? "",
  );
  const metadata = new Map<
    string,
    { note: string; comments: ExcelComment[]; originals: ExcelComment[] }
  >();
  let parsed: ParsedTimeline | undefined;
  for (const sheet of elements(child(workbook, "sheets"), "sheet")) {
    const target = rels.find(
      (r) => r.id === sheet.attrs["r:id"] && r.type === "worksheet",
    );
    if (!target) continue;
    const root = await pkg.xml(target.part);
    const rows = elements(child(root, "sheetData"), "row");
    const cells = (row?: Node) =>
      new Map(
        elements(row, "c").map((c) => [c.attrs.r?.replace(/\d+$/, ""), c]),
      );
    const header = cells(rows[0]);
    const metaHeader = readValue(header.get("A"), strings);
    if (
      metaHeader === "FynFlow comment metadata v1" ||
      metaHeader === "PM Cortex comment metadata v1"
    ) {
      for (const row of rows.slice(1)) {
        const values = cells(row);
        const at = (col: string) => String(readValue(values.get(col), strings));
        const key = JSON.stringify([at("B"), at("C")]);
        const stored = metadata.get(key) ?? {
          note: at("D"),
          comments: [],
          originals: [],
        };
        const target =
          at("A") === "source" ? stored.originals : stored.comments;
        target.push(exportedComment.parse(JSON.parse(at("E"))));
        metadata.set(key, stored);
      }
      continue;
    }
    if (
      !/^project$/i.test(String(readValue(header.get("A"), strings)).trim()) ||
      !/activity/i.test(String(readValue(header.get("B"), strings)))
    )
      continue;
    if (parsed)
      throw Error(
        "Multiple timeline worksheets found. Choose a workbook containing one timeline.",
      );
    const book: ParsedTimeline = {
      fileName,
      fingerprint: createHash("sha256").update(buffer).digest("hex"),
      worksheet: sheet.attrs.name!,
      projects: [],
      groups: [],
      activities: [],
      periods: [],
      warnings: [],
      errors: [],
    };
    const weeks = cells(rows[1]);
    const periods = new Map<string, ExcelPeriod>();
    const mergedMonths = new Map<number, string>();
    const projectMergeEnds = new Map<number, number>();
    for (const merge of elements(child(root, "mergeCells"), "mergeCell")) {
      const ref = merge.attrs.ref ?? "";
      const projectMerge = /^A([1-9]\d*):A([1-9]\d*)$/.exec(ref);
      if (projectMerge) {
        projectMergeEnds.set(Number(projectMerge[1]), Number(projectMerge[2]));
        continue;
      }
      const range = /^([A-Z]+)1:([A-Z]+)1$/.exec(ref);
      if (!range) continue;
      const first = columnIndex(range[1]!),
        last = columnIndex(range[2]!);
      if (last - first > 480 || last < first)
        throw Error("Invalid merged header range.");
      for (let i = first; i <= last; i++) mergedMonths.set(i, range[1]!);
    }
    let month: ReturnType<typeof monthHeader> | undefined;
    const seen = new Set<string>();
    for (const [col, weekCell] of weeks) {
      if (!col || columnIndex(col) < 5) continue;
      const label = String(readValue(weekCell, strings)).trim();
      if (!label) continue;
      const match = /^W([1-4])$/i.exec(label);
      if (!match) throw Error(`Invalid weekly header at ${weekCell.attrs.r}.`);
      const raw = readValue(
        header.get(mergedMonths.get(columnIndex(col)) ?? col),
        strings,
      );
      if (raw === "" && match[1] === "1")
        throw Error(`Missing month for ${col}1.`);
      if (raw !== "") month = monthHeader(raw, date1904);
      if (
        !month ||
        !Number.isFinite(month.year) ||
        month.year < 1900 ||
        month.year > 9999
      )
        throw Error("Invalid weekly month header.");
      const period = {
        ...month,
        week: Number(match[1]) as ExcelPeriod["week"],
      };
      const key = JSON.stringify(period);
      if (seen.has(key)) throw Error("Duplicate weekly period.");
      seen.add(key);
      periods.set(col, period);
      book.periods.push(period);
    }
    const indexes = book.periods.map((p) => p.year * 12 + p.month);
    if (
      indexes.length &&
      Math.max(...indexes) - Math.min(...indexes) >= MAX_TIMELINE_MONTHS
    )
      throw Error(
        "This workbook exceeds the supported timeline span. Split it into smaller periods.",
      );
    if (
      !periods.size ||
      periods.size > MAX_TIMELINE_MONTHS * 4 ||
      rows.length > 5000 ||
      periods.size * rows.length > 500000
    )
      throw Error("Missing weeks or timeline exceeds supported dimensions.");
    const comments = await readComments(pkg, target.part, people);
    let project = "",
      group: string | null = null;
    let projectMergeEnd = 0;
    const projectNames = new Set<string>();
    for (const row of rows.slice(2)) {
      const byCol = cells(row);
      const rowNo = Number(row.attrs.r);
      const value = (col: string) => String(readValue(byCol.get(col), strings));
      const mergedProjectContinuation = rowNo <= projectMergeEnd;
      projectMergeEnd = projectMergeEnds.get(rowNo) ?? projectMergeEnd;
      const rawProject = mergedProjectContinuation ? "" : value("A");
      const label = value("B"),
        status = value("C"),
        notes = value("D");
      const fill = (col: string) =>
        styles[Number(byCol.get(col)?.attrs.s ?? 0)] ?? null;
      if (rawProject.trim()) {
        if (rawProject.trim() !== project.trim() || !label.trim()) group = null;
        project = rawProject;
        if (!projectNames.has(project.trim())) {
          book.projects.push(project);
          projectNames.add(project.trim());
        }
      }
      const sectionFill = fill("B");
      const projectFill = fill("A");
      const band =
        sectionFill &&
        (projectFill === sectionFill ||
          (mergedProjectContinuation &&
            !projectFill &&
            sectionFill !== "#FFFFFF"));
      const positions: ExcelPosition[] = [];
      for (const [col, p] of periods) {
        const address = col + rowNo;
        const raw = readValue(byCol.get(col), strings);
        const threads = comments.get(address) ?? [];
        comments.delete(address);
        const color = fill(col);
        const marker =
          color && color !== "#FFFFFF" && color !== sectionFill ? color : null;
        if (raw === "" && !threads.length && !marker) continue;
        const numericString = typeof raw === "string" && isNumericCellText(raw);
        const count =
          typeof raw === "number" || numericString ? Number(raw) : null;
        if (
          count !== null &&
          (!Number.isFinite(count) ||
            count > Number.MAX_SAFE_INTEGER ||
            count < 0)
        )
          book.errors.push(`Invalid count at ${address}.`);
        positions.push({
          ...p,
          address,
          raw: raw === "" ? null : raw,
          count,
          fill: marker,
          comments: threads,
        });
      }
      for (const [col, c] of byCol) {
        if (
          col &&
          columnIndex(col) > 4 &&
          !periods.has(col) &&
          readValue(c, strings) !== ""
        )
          book.errors.push(`Missing period for ${c.attrs.r}.`);
      }
      if (!label.trim()) {
        if (notes.trim() || status.trim() || positions.length)
          book.errors.push(`Missing activity at row ${rowNo}.`);
        continue;
      }
      if (!project.trim()) {
        book.errors.push(`Missing project at row ${rowNo}.`);
        continue;
      }
      if (
        !rawProject.trim() &&
        !status.trim() &&
        !notes.trim() &&
        !positions.length &&
        band
      ) {
        group = label.trim();
        book.groups.push({ project, name: group, row: rowNo });
        continue;
      }
      const name = activityName(label);
      if (name === "Additional Request") group = null;
      book.activities.push({
        row: rowNo,
        project,
        group,
        label,
        name,
        status,
        notes,
        cells: positions,
      });
    }
    for (const ref of comments.keys())
      book.errors.push(`Comment outside an activity period at ${ref}.`);
    parsed = book;
  }
  if (parsed && !parsed.activities.length && !parsed.groups.length)
    parsed.errors.push("No activities or groups were found.");
  if (!parsed)
    throw Error(
      "No worksheet contains the Project and Activity timeline headers.",
    );
  for (const activity of parsed.activities)
    for (const cell of activity.cells) {
      const stored = metadata.get(
        JSON.stringify([parsed.worksheet, cell.address]),
      );
      if (!stored) continue;
      if (stored.originals.length) cell.originalComments = stored.originals;
      if (!stored.comments.length) continue;
      if (
        cell.comments.length === 1 &&
        cell.comments[0]?.body === stored.note &&
        stored.comments.map((c) => c.body).join("\n\n") === stored.note
      )
        cell.comments = stored.comments;
      else {
        cell.originalComments ??= stored.comments;
        parsed.warnings.push(
          `Edited note at ${cell.address}; using the visible workbook text.`,
        );
      }
    }
  return parsed;
}
