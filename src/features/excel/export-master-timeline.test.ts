import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { createInitialMockDataset } from "@/data/mock-dataset";
import { buildTimelineIndex } from "@/lib/calculations/timeline";
import { getMonthsInRange } from "@/lib/utils/date";
import { mockReportingRepository } from "@/services/mock/mock-reporting-repository";
import {
  buildExportFilename,
  buildMasterTimelineWorkbook,
  columnNumberToLetter,
} from "@/features/excel/export-master-timeline";
import {
  buildProjectWorkloadFilename,
  buildProjectWorkloadWorkbook,
} from "@/features/excel/export-project-workload";
import { computeProjectWorkloadSummary } from "@/lib/calculations/project-workload";
import { richTextJsonToPlainText } from "@/features/excel/timeline-comment-formatter";
import type { TimelineRow } from "@/types/domain";

function groupRowsByProject(rows: TimelineRow[]): Map<string, TimelineRow[]> {
  const map = new Map<string, TimelineRow[]>();
  for (const r of rows) {
    const list = map.get(r.projectId);
    if (list) list.push(r);
    else map.set(r.projectId, [r]);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.order - b.order);
  }
  return map;
}

describe("Master Timeline Excel Export", () => {
  it("generates dynamic descriptive filenames for single month, range, and full year", () => {
    expect(
      buildExportFilename(getMonthsInRange(2026, 12, 2026, 12), "weekly")
    ).toBe("PM_Cortex_Weekly_Timeline_Dec_2026.xlsx");

    expect(
      buildExportFilename(getMonthsInRange(2026, 11, 2027, 1), "weekly")
    ).toBe("PM_Cortex_Weekly_Timeline_Nov_2026-Jan_2027.xlsx");

    expect(
      buildExportFilename(getMonthsInRange(2026, 1, 2026, 12), "monthly")
    ).toBe("PM_Cortex_Monthly_Timeline_2026.xlsx");

    expect(columnNumberToLetter(1)).toBe("A");
    expect(columnNumberToLetter(27)).toBe("AA");
  });

  it("converts Tiptap rich text JSON into readable plain text preserving lists and Unicode", () => {
    const plain = richTextJsonToPlainText({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Executive Summary – Q4" }],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "First bullet item" }],
                },
              ],
            },
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Second bullet item" }],
                },
              ],
            },
          ],
        },
        {
          type: "orderedList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Step one" }],
                },
              ],
            },
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Step two" }],
                },
              ],
            },
          ],
        },
      ],
    });

    expect(plain).toBe(
      "Executive Summary – Q4\n• First bullet item\n• Second bullet item\n1. Step one\n2. Step two"
    );
    expect(plain).not.toContain("<p>");
    expect(plain).not.toContain("<ul>");
  });

  it("exports a valid multi-month Weekly XLSX workbook with formulas, overrides, cell notes, and Activity Details", async () => {
    let dataset = createInitialMockDataset();
    // Add a rich-text comment on an empty cell (SIS Reporting Dec W2, count = 0)
    dataset = mockReportingRepository.saveCommentOverride(dataset, {
      projectId: "proj-sis",
      rowId: "row-sis-rep",
      year: 2026,
      month: 12,
      week: 2,
      plainText: "Pending stakeholder sign-off – no activities counted yet",
      commentJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Pending stakeholder sign-off – no activities counted yet",
              },
            ],
          },
        ],
      },
      commentHtml:
        "<p><strong>Pending</strong> stakeholder sign-off – no activities counted yet</p>",
      sourceSnapshot: "",
    });

    const months = getMonthsInRange(2026, 11, 2027, 1);
    const rowsByProject = groupRowsByProject(dataset.timelineRows);
    const timelineIndex = buildTimelineIndex({
      projects: dataset.projects,
      rows: dataset.timelineRows,
      entries: dataset.timelineEntries,
      tasks: dataset.klaarinTasks,
      overrides: dataset.manualOverrides,
      months,
    });

    const workbook = await buildMasterTimelineWorkbook({
      projects: dataset.projects,
      rowsByProject,
      months,
      timelineIndex,
      viewMode: "weekly",
      generatedAt: new Date("2026-12-07T02:30:00Z"),
    });

    // Round-trip through real XLSX buffer to guarantee structural validity
    const buffer = await workbook.xlsx.writeBuffer();
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(buffer);

    expect(reloaded.worksheets.map((w) => w.name)).toEqual([
      "Master Timeline",
      "Activity Details",
    ]);

    const main = reloaded.getWorksheet("Master Timeline")!;
    expect(main.getCell("A1").value).toBe("IT PROJECT PORTFOLIO");
    expect(main.getCell("A2").value).toBe("Weekly Timeline Report");

    // Frozen panes & hidden gridlines (freezes Project / Activity + Status + Notes columns)
    expect(main.views[0]?.state).toBe("frozen");
    expect((main.views[0] as { xSplit?: number } | undefined)?.xSplit).toBe(3);
    expect(main.views[0]?.showGridLines).toBe(false);
    expect(main.getCell("B6").value).toBe("Status");
    expect(main.getCell("C6").value).toBe("Notes");

    // Project header strips technical code prefix ("ALP — ") and has no Klaarin ID
    expect(main.getCell("A8").value).toBe("Alpha Web Portal");
    expect(main.getCell("B8").value).toBeNull();
    expect(main.getCell("C8").value).toBeNull();

    // SIS Maintenance row is Row 9; Col B = Status, Col C = Notes, Nov = cols D..G (4..7), Dec W1 = col H (8)
    // Pre-seeded override sets SIS Maintenance Dec W1 = 4 (overriding raw source 3)
    const sisMaintDecW1 = main.getCell("H9");
    expect(sisMaintDecW1.value).toBe(4);
    expect(sisMaintDecW1.note).toBeTruthy();

    // Empty cell (SIS Reporting = Row 12, Dec W2 = col I) keeps null value but still carries its Excel cell note
    const emptyWithComment = main.getCell("I12");
    expect(emptyWithComment.value).toBeNull();
    expect(JSON.stringify(emptyWithComment.note)).toContain(
      "Pending stakeholder sign-off"
    );
    expect(JSON.stringify(emptyWithComment.note)).not.toContain("<strong>");

    // Verify PORTFOLIO TOTAL uses SUM formula and matches timelineIndex.grandTotal exactly
    const lastRowNum = main.rowCount;
    expect(main.getCell(`A${lastRowNum}`).value).toBe("PORTFOLIO TOTAL");
    expect(main.getCell(`B${lastRowNum}`).value).toBeNull();
    const totalColLetter = columnNumberToLetter(4 + months.length * 4);
    const portfolioTotalVal = main.getCell(`${totalColLetter}${lastRowNum}`).value as {
      formula: string;
      result: number;
    };
    expect(portfolioTotalVal.formula).toMatch(/^SUM\(/);
    expect(portfolioTotalVal.result).toBe(timelineIndex.grandTotal);

    // Verify Activity Details worksheet has frozen header, autoFilter, and readable rows
    const details = reloaded.getWorksheet("Activity Details")!;
    expect(details.getCell("A1").value).toBe("Project");
    expect(details.getCell("G1").value).toBe("Timeline Comment");
    expect(details.rowCount).toBeGreaterThan(10);
    expect(details.views[0]?.state).toBe("frozen");
    expect(details.autoFilter).toBeTruthy();
  });

  it("exports Monthly view with combined W1–W4 cell notes, Status column, and respects project & activity filters", async () => {
    let dataset = createInitialMockDataset();
    dataset = mockReportingRepository.updateStatus(dataset, "status-live", {
      name: "Production Live",
      colorHex: "#15803D",
    });
    dataset = mockReportingRepository.updateTimelineRowStatus(
      dataset,
      "row-sis-maint",
      "status-live"
    );
    dataset = mockReportingRepository.saveTimelineRowNotes(dataset, {
      rowId: "row-sis-maint",
      plainText: "Scope overview\n• Verify SSL renewals\n• Confirm DNS failover",
      notesJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Scope overview" }],
          },
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Verify SSL renewals" }],
                  },
                ],
              },
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Confirm DNS failover" }],
                  },
                ],
              },
            ],
          },
        ],
      },
      notesHtml:
        "<p>Scope overview</p><ul><li><p>Verify SSL renewals</p></li><li><p>Confirm DNS failover</p></li></ul>",
    });
    const months = getMonthsInRange(2026, 12, 2027, 1);
    const filteredProjects = dataset.projects.filter((p) => p.id === "proj-sis");
    const filteredRows = dataset.timelineRows.filter(
      (r) => r.projectId === "proj-sis" && r.name.toLowerCase().includes("maint")
    );
    const rowsByProject = groupRowsByProject(filteredRows);

    const timelineIndex = buildTimelineIndex({
      projects: filteredProjects,
      rows: dataset.timelineRows,
      entries: dataset.timelineEntries,
      tasks: dataset.klaarinTasks,
      overrides: dataset.manualOverrides,
      months,
    });

    const workbook = await buildMasterTimelineWorkbook({
      projects: filteredProjects,
      rowsByProject,
      months,
      timelineIndex,
      viewMode: "monthly",
      statuses: dataset.statuses,
    });

    const main = workbook.getWorksheet("Master Timeline")!;
    expect(main.getCell("A2").value).toBe("Monthly Timeline Report");
    expect(main.getCell("B6").value).toBe("Status");
    expect(main.getCell("C6").value).toBe("Notes");
    // Row 6 = header, Row 7 = Alpha Web Portal, Row 8 = Maintenance, Row 9 = Project Total, Row 10 = PORTFOLIO TOTAL
    expect(main.getCell("A7").value).toBe("Alpha Web Portal");
    expect(main.getCell("A8").value).toBe("Maintenance");
    expect(main.getCell("B8").value).toBe("Production Live");
    expect(main.getCell("C8").value).toBe(
      "Scope overview\n• Verify SSL renewals\n• Confirm DNS failover"
    );
    expect(main.getCell("C8").alignment?.wrapText).toBe(true);
    expect(main.getCell("A9").value).toBe("Project Total");
    expect(main.getCell("B9").value).toBeNull();
    expect(main.getCell("C9").value).toBeNull();
    expect(main.getCell("A10").value).toBe("PORTFOLIO TOTAL");
    expect(main.getCell("B10").value).toBeNull();
    expect(main.getCell("C10").value).toBeNull();

    // Monthly Dec 2026 cell (D8) combines weekly notes with W1/W2/W3/W4 labels
    const decCellNote = String(main.getCell("D8").note ?? "");
    expect(decCellNote).toContain("W1:");
    expect(decCellNote).toContain("W2:");

    // Grand total (F10) equals Maintenance row total (F8) and has no double counting
    const rowTotal = main.getCell("F8").value as { formula: string; result: number };
    const grandTotal = main.getCell("F10").value as { formula: string; result: number };
    expect(rowTotal.formula).toBe("SUM(D8:E8)");
    expect(grandTotal.result).toBe(rowTotal.result);
    expect(grandTotal.result).toBeGreaterThan(0);
  });

  it("exports Overview Project Workload workbook and Master Timeline dual-section workbook (Section A + Section B)", async () => {
    const dataset = createInitialMockDataset();
    const months = getMonthsInRange(2026, 12, 2026, 12);
    const activeProjects = dataset.projects.filter((p) => !p.isArchived);
    const summary = computeProjectWorkloadSummary({
      projects: activeProjects,
      integrations: dataset.integrations,
      tasks: dataset.klaarinTasks,
      timeEntries: dataset.timeEntries,
      months,
      capacity: dataset.settings.workingCapacity,
    });

    expect(buildProjectWorkloadFilename(summary, "tasks")).toBe(
      "PM_Cortex_Project_Workload_Dec_2026.xlsx"
    );

    const overviewWb = await buildProjectWorkloadWorkbook({
      summary,
      viewMode: "weekly",
      metric: "tasks",
    });
    const overviewSheet = overviewWb.getWorksheet("Project Workload")!;
    expect(overviewSheet.getCell("A6").value).toBe("Project");
    expect(overviewSheet.getCell(`A${overviewSheet.rowCount}`).value).toBe(
      "PORTFOLIO TOTAL"
    );

    // Master Timeline export with Section A (Klaarin summary) + Section B (Master Timeline)
    const rowsByProject = groupRowsByProject(dataset.timelineRows);
    const timelineIndex = buildTimelineIndex({
      projects: activeProjects,
      rows: dataset.timelineRows,
      entries: dataset.timelineEntries,
      tasks: dataset.klaarinTasks,
      overrides: dataset.manualOverrides,
      months,
    });
    const dualWb = await buildMasterTimelineWorkbook({
      projects: activeProjects,
      rowsByProject,
      months,
      timelineIndex,
      viewMode: "weekly",
      statuses: dataset.statuses,
      workloadSummary: summary,
    });
    const dualSheet = dualWb.getWorksheet("Master Timeline")!;
    expect(String(dualSheet.getCell("A6").value)).toContain("SECTION A");
    let foundSectionB = false;
    dualSheet.eachRow((r) => {
      if (String(r.getCell(1).value ?? "").includes("SECTION B")) {
        foundSectionB = true;
      }
    });
    expect(foundSectionB).toBe(true);
    expect(dualWb.getWorksheet("Activity Details")).toBeDefined();
  });
});
