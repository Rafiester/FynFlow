import { commentLines } from "./parser-boundary";
import { activityHierarchy, orderProjects } from "./timeline-hierarchy";
import type { ReportingDataset, WeekBucketNumber } from "@/types/domain";
import { buildTimelineIndex, makeCellKey } from "@/lib/calculations/timeline";
import { resolveEffectiveCellFillHex } from "@/lib/utils/timeline-colors";
import {
  formatCellCommentPlainText,
  getActivityRowNotesPlainText,
} from "./timeline-comment-formatter";

export async function exportTimelineTemplate(
  dataset: ReportingDataset,
  projectIds: string[],
  months: { year: number; month: number }[],
) {
  const { default: ExcelJSRuntime } = await import("exceljs");
  const workbook = new ExcelJSRuntime.Workbook();
  const sheet = workbook.addWorksheet("Weekly Timeline", {
    views: [{ state: "frozen", xSplit: 4, ySplit: 2 }],
  });
  // Classic Excel notes expose one author. Keep threaded identities/replies in a companion sheet.
  const metadata = workbook.addWorksheet("Timeline comment metadata", {
    state: "hidden",
  });
  metadata.addRow([
    "FynFlow comment metadata v1",
    "Worksheet",
    "Cell",
    "Displayed note",
    "Source comments",
  ]);
  sheet.addRow(["Project", "Activity / Deliverables", "Status", "Notes"]);
  sheet.getColumn(1).width = 24;
  sheet.getColumn(2).width = 40;
  sheet.getColumn(3).width = 16;
  sheet.getColumn(4).width = 32;
  const weeks: WeekBucketNumber[] = [1, 2, 3, 4];
  const projects = orderProjects(
    dataset.projects.filter((p) => projectIds.includes(p.id)),
    projectIds,
  );
  const index = buildTimelineIndex({
    projects,
    rows: dataset.timelineRows,
    entries: dataset.timelineEntries,
    tasks: dataset.klaarinTasks,
    overrides: dataset.manualOverrides,
    months,
    buckets: dataset.settings.timeline.buckets,
  });
  const names = new Map(dataset.statuses.map((s) => [s.id, s.name]));

  for (const [i, m] of months.entries()) {
    const col = 5 + i * 4;
    sheet.mergeCells(1, col, 1, col + 3);
    sheet.getCell(1, col).value = new Intl.DateTimeFormat("en", {
      year: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(m.year, m.month - 1, 1)));
    weeks.forEach((w, j) => {
      sheet.getCell(2, col + j).value = "W" + w;
      sheet.getColumn(col + j).width = 7;
    });
  }
  function band(values: (string | null)[], color: string) {
    const row = sheet.addRow(values);
    for (let i = 1; i <= 4; i++)
      row.getCell(i).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: color },
      };
    row.font = { bold: true };
  }
  for (const p of projects) {
    band([p.name], "FFCBD5E1");
    let lastGroup: string | null = null;
    const rows = dataset.timelineRows
      .filter((r) => r.projectId === p.id)
      .sort((a, b) => a.order - b.order);
    const groups =
      dataset.activityGroups?.filter((g) => g.projectId === p.id) ?? [];
    for (const block of activityHierarchy(rows, groups)) {
      if (block.group) band([null, block.group.name], "FFE2E8F0");
      else if (lastGroup) band([p.name], "FFCBD5E1");
      lastGroup = block.group?.id ?? null;
      for (const row of block.rows) {
        const dest = sheet.addRow([
          p.name,
          row.name,
          names.get(row.statusId ?? "") ?? null,
          row.notes ?? getActivityRowNotesPlainText(row),
        ]);
        dest.getCell(4).alignment = { wrapText: true };
        months.forEach((m, i) =>
          weeks.forEach((w) => {
            const cell = index.cellsByKey.get(
              makeCellKey(p.id, row.id, m.year, m.month, w),
            )!;
            const source = cell.entries.find((e) => e.excel)?.excel;
            const out = dest.getCell(4 + i * 4 + w);
            const hasCount =
              cell.hasManualOverride ||
              cell.baseCount > 0 ||
              (source && source.count !== null);
            if (hasCount) out.value = cell.finalCount;
            else if (typeof source?.raw === "string") out.value = source.raw;
            const effectiveFill = resolveEffectiveCellFillHex(
              cell.cellColor,
              source?.fill,
            );
            if (effectiveFill)
              out.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FF" + effectiveFill.slice(1) },
              };
            const original =
              source &&
              !cell.hasCommentOverride &&
              !cell.linkedTasks.length &&
              cell.entries.length === 1;
            const note = original
              ? (hasCount
                  ? commentLines(source)
                  : source.comments.map((c) => c.body)
                ).join("\n\n")
              : formatCellCommentPlainText(cell);
            if (note) {
              // ExcelJS omits a null cell's note model. An empty string remains count-less.
              if (out.value === null) out.value = "";
              out.note = note;
            }
            const originals =
              source?.originalComments ?? (!original ? source?.comments : []);
            for (const c of originals ?? []) {
              metadata.addRow([
                "source",
                sheet.name,
                out.address,
                note,
                JSON.stringify(c),
              ]);
            }
            if (original)
              for (const c of source.comments) {
                metadata.addRow([
                  "comment",
                  sheet.name,
                  out.address,
                  note,
                  JSON.stringify(c),
                ]);
              }
          }),
        );
      }
    }
  }
  return workbook.xlsx.writeBuffer();
}
