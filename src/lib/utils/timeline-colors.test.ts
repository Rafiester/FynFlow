import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { createInitialMockDataset } from "@/data/mock-dataset";
import { exportTimelineTemplate } from "@/features/excel/export-timeline-template";
import { parseTimeline } from "@/features/excel/parse-timeline";
import { computeTimelineCell, makeCellKey } from "@/lib/calculations/timeline";
import { getMonthsInRange } from "@/lib/utils/date";
import { mockReportingRepository } from "@/services/mock/mock-reporting-repository";
import {
  NO_COLOR_OVERRIDE,
  TIMELINE_COLOR_PALETTE,
  resolveEffectiveCellFillHex,
  resolveTimelineDisplayColor,
} from "./timeline-colors";

describe("Timeline color normalization & independent cell persistence", () => {
  it("normalizes bright Excel fills into soft Atlassian palette without modifying stored fills", () => {
    expect(TIMELINE_COLOR_PALETTE).toHaveLength(7);

    // Saturated Excel green/red/yellow map to soft Atlassian pastels
    expect(resolveTimelineDisplayColor("#00FF00")?.lightBg).toBe("#BAF3DB");
    expect(resolveTimelineDisplayColor("#FF0000")?.lightBg).toBe("#FFD5D2");
    expect(resolveTimelineDisplayColor("#FFFF00")?.lightBg).toBe("#FFF0B3");
    expect(resolveTimelineDisplayColor("#0070C0")?.lightBg).toBe("#CCE0FF");

    // Dark theme values remain accessible and distinct
    expect(resolveTimelineDisplayColor("#BAF3DB")?.darkBg).toBe("#164B35");

    // Explicit No Color clears visual fill cleanly
    expect(resolveTimelineDisplayColor(NO_COLOR_OVERRIDE)).toBeNull();
    expect(resolveEffectiveCellFillHex(NO_COLOR_OVERRIDE, "#00FF00")).toBeNull();
    expect(resolveEffectiveCellFillHex(null, "#00FF00")).toBe("#00FF00");
  });

  it("persists color-only cells and range colors without fabricating numeric counts, and decouples comment deletion from color", () => {
    const base = createInitialMockDataset();
    const project = base.projects[0]!;
    const row = base.timelineRows.find((r) => r.projectId === project.id)!;

    // 1. Apply color to two empty cells -> must keep finalCount === 0 and hasComment === false
    const colored = mockReportingRepository.saveTimelineCellColors(base, {
      cells: [
        { projectId: project.id, rowId: row.id, year: 2027, month: 4, week: 1, cellColor: "#BAF3DB" },
        { projectId: project.id, rowId: row.id, year: 2027, month: 4, week: 2, cellColor: "#CCE0FF" },
      ],
    });

    const w1Cell = computeTimelineCell({
      projectId: project.id,
      rowId: row.id,
      year: 2027,
      month: 4,
      week: 1,
      entries: colored.timelineEntries,
      tasks: colored.klaarinTasks,
      override: colored.manualOverrides.find(
        (o) => o.cellKey === makeCellKey(project.id, row.id, 2027, 4, 1),
      ),
    });
    expect(w1Cell.cellColor).toBe("#BAF3DB");
    expect(w1Cell.finalCount).toBe(0);
    expect(w1Cell.hasManualOverride).toBe(false);
    expect(w1Cell.hasComment).toBe(false);

    // 2. Add comment on colored cell, then delete comment -> color stays #BAF3DB while hasComment flips false
    const commented = mockReportingRepository.saveTimelineCellEdit(colored, {
      projectId: project.id,
      rowId: row.id,
      year: 2027,
      month: 4,
      week: 1,
      overriddenCount: null,
      isLocked: false,
      comment: {
        plainText: "Pending UAT deploy",
        commentJson: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Pending UAT deploy" }] }] },
        commentHtml: "<p>Pending UAT deploy</p>",
        sourceSnapshot: "",
      },
    });
    const ovCommented = commented.manualOverrides.find(
      (o) => o.cellKey === makeCellKey(project.id, row.id, 2027, 4, 1),
    );
    expect(
      computeTimelineCell({
        projectId: project.id,
        rowId: row.id,
        year: 2027,
        month: 4,
        week: 1,
        entries: commented.timelineEntries,
        tasks: commented.klaarinTasks,
        override: ovCommented,
      }).hasComment,
    ).toBe(true);

    const uncommented = mockReportingRepository.saveTimelineCellEdit(commented, {
      projectId: project.id,
      rowId: row.id,
      year: 2027,
      month: 4,
      week: 1,
      overriddenCount: null,
      isLocked: false,
      clearComment: { hasSourceComments: false },
    });
    const afterRemove = computeTimelineCell({
      projectId: project.id,
      rowId: row.id,
      year: 2027,
      month: 4,
      week: 1,
      entries: uncommented.timelineEntries,
      tasks: uncommented.klaarinTasks,
      override: uncommented.manualOverrides.find(
        (o) => o.cellKey === makeCellKey(project.id, row.id, 2027, 4, 1),
      ),
    });
    expect(afterRemove.hasComment).toBe(false);
    expect(afterRemove.cellColor).toBe("#BAF3DB");
    expect(afterRemove.finalCount).toBe(0);
  });

  it("round-trips color-only cells across Excel template export and re-import without inserting count=1", async () => {
    const base = createInitialMockDataset();
    const project = base.projects[0]!;
    const row = base.timelineRows.find((r) => r.projectId === project.id)!;

    const updated = mockReportingRepository.saveTimelineCellColors(base, {
      cells: [
        { projectId: project.id, rowId: row.id, year: 2027, month: 3, week: 2, cellColor: "#FFF0B3" },
      ],
    });
    const months = getMonthsInRange(2027, 3, 2027, 3);
    const buf = await exportTimelineTemplate(updated, [project.id], months);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const parsed = await parseTimeline(Buffer.from(buf as ArrayBuffer), "roundtrip.xlsx");
    const targetActivity = parsed.activities.find((a) => a.name === row.name);
    const targetCell = targetActivity?.cells.find(
      (c) => c.year === 2027 && c.month === 3 && c.week === 2,
    );
    expect(targetCell?.fill).toBe("#FFF0B3");
    expect(targetCell?.count).toBeNull();
  });
});
