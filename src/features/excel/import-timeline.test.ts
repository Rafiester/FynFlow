import { computeTeamWorkload } from "@/lib/calculations/workload";
import { computePortfolioMetrics } from "@/lib/calculations/timeline";
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { createInitialMockDataset } from "@/data/mock-dataset";
import type { ReportingDataset } from "@/types/domain";
import { parseTimeline } from "./parse-timeline";
import {
  importOptions,
  planImport,
  projectMatches,
  validateAliases,
} from "./import-plan";
import { activityName, sourceCounts } from "./parser-boundary";
import { exportTimelineTemplate } from "./export-timeline-template";
import { computeTimelineCell } from "@/lib/calculations/timeline";

function emptyWorkspace(): ReportingDataset {
  const sample = createInitialMockDataset();
  return {
    ...sample,
    projects: [],
    activityGroups: [],
    timelineRows: [],
    timelineEntries: [],
    manualOverrides: [],
    klaarinTasks: [],
    importBatches: [],
  };
}
async function fixture() {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Introduction").addRow(["Overview"]);
  const sheet = workbook.addWorksheet("Test schedule");
  sheet.addRow([
    "Project",
    "Activity / Deliverables",
    "Status",
    "Notes",
    new Date(Date.UTC(2031, 0, 1)),
  ]);
  sheet.mergeCells("E1:H1");
  sheet.addRow(["", "", "", "", "W1", "W2", "W3", "W4"]);
  sheet.addRow(["Orchard"]);
  const group = sheet.addRow([null, "Preparation"]);
  for (const i of [1, 2])
    group.getCell(i).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFE0E0E0" },
    };
  const activity = sheet.addRow([
    "Orchard",
    "– UI/UX",
    "Done",
    " A  note\n\n<text> ",
    0,
    3,
    "A label",
    "",
  ]);
  activity.getCell(6).numFmt = ";;;";
  activity.getCell(7).note = "A label";
  activity.getCell(8).note = "A legacy\nnote";
  const standalone = sheet.addRow([null, "Additional Requests"]);
  standalone.getCell(5).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF66AA33" },
  };
  sheet.addRow(["Other", "• Other activity"]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
describe("weekly workbook import", () => {
  it("reads dates, hidden raw counts, explicit zero, text, VML-associated notes, empty activities and independent markers", async () => {
    const book = await parseTimeline(await fixture(), "test.xlsx");
    expect(book.errors).toEqual([]);
    expect(sourceCounts(book)).toEqual({
      projects: 2,
      groups: 1,
      activities: 3,
      months: 1,
      weeks: 4,
      numeric: 2,
      text: 1,
      commentOnly: 1,
      colorOnly: 1,
      positions: 5,
      comments: 2,
      notes: 1,
      emptyActivities: 1,
    });
    const first = book.activities[0]!;
    expect(first.notes).toBe(" A  note\n\n<text> ");
    expect(first.name).toBe("UI/UX");
    expect(first.cells.map((c) => c.count)).toEqual([0, 3, null, null]);
    expect(first.cells[3]?.comments[0]?.body).toBe("A legacy\nnote");
    expect(book.activities[1]?.group).toBeNull();
    expect(book.activities[2]?.project).toBe("Other");
    expect(activityName("  - Kick-Off / N+1")).toBe("Kick-Off / N+1");
  });
  it("matches exact aliases and prefixes without merging similarly named projects", () => {
    const projects = ["Delivery", "Delivery Mobile"].map((name, i) => ({
      ...createInitialMockDataset().projects[0]!,
      id: String(i),
      name,
      code: "project" + i,
      aliases: [i ? "DM" : "DL"],
    }));
    for (const input of ["ＤＬ", " dl ", "DL — Delivery", "DL: Delivery"])
      expect(projectMatches(projects, input).map((p) => p.id)).toEqual(["0"]);
    expect(projectMatches(projects, "Delivery Mobile")[0]?.id).toBe("1");
    expect(projectMatches(projects, "Delivery Room")).toEqual([]);
    expect(() => validateAliases(projects, "1", ["Dl"])).toThrow();
  });
  it("reimports a detailed export and preserves protected values, links, row order and stable identities", async () => {
    const book = await parseTimeline(await fixture(), "test.xlsx");
    const options = importOptions.parse({
      projects: { Orchard: "new", Other: "new" },
    });
    const first = planImport(
      emptyWorkspace(),
      book,
      options,
      "administrator",
      "tester",
    );
    expect(first.issues).toEqual([]);
    const { next } = first;
    const bytes = await exportTimelineTemplate(
      next,
      next.projects.map((p) => p.id),
      [{ year: 2031, month: 1 }],
    );
    const reloaded = await parseTimeline(Buffer.from(bytes), "new.xlsx");
    expect(sourceCounts(reloaded)).toEqual(sourceCounts(book));
    const row = next.timelineRows[0]!;
    row.notes = "Edited";
    row.statusId = null;
    next.timelineEntries[0]!.linkedKlaarinTaskId = "explicit-link";
    const repeated = planImport(
      next,
      book,
      importOptions.parse({}),
      "project_manager",
      "tester",
    );
    expect(repeated.issues).toEqual([]);
    expect(repeated.counts).toMatchObject({
      activitiesCreated: 0,
      activitiesUpdated: 0,
      cellsCreated: 0,
      cellsUpdated: 0,
      cellsUnchanged: 5,
      notesImported: 0,
      commentsImported: 0,
    });
    expect(repeated.conflicts.map((c) => c.key)).toEqual([
      "5-status",
      "5-notes",
    ]);
    expect(repeated.next.timelineRows).toEqual(next.timelineRows);
    expect(repeated.next.timelineEntries).toEqual(next.timelineEntries);
    expect(repeated.next.manualOverrides).toBe(next.manualOverrides);
    expect(repeated.next.klaarinTasks).toBe(next.klaarinTasks);
    const text = next.timelineEntries[2]!;
    const computed = computeTimelineCell({
      ...text,
      entries: [text],
      tasks: [],
    });
    expect(computed.generatedComments).toEqual(["A label"]);
    expect(computed.finalCount).toBe(0);
    const shorter = {
      ...book,
      activities: book.activities.map((a) => ({ ...a, cells: [] })),
    };
    expect(
      planImport(
        next,
        shorter,
        importOptions.parse({}),
        "administrator",
        "test",
      ).removals,
    ).toHaveLength(0);
    const replaced = planImport(
      next,
      shorter,
      importOptions.parse({ replace: true }),
      "administrator",
      "test",
    );
    expect(replaced.removals).toHaveLength(4);
    expect(replaced.next.timelineEntries).toEqual([next.timelineEntries[0]]);
  });
  it("requires an explicit choice to remap an existing status even when its old name matches the source label", async () => {
    const book = await parseTimeline(await fixture(), "test.xlsx");
    const first = planImport(
      emptyWorkspace(),
      book,
      importOptions.parse({ projects: { Orchard: "new", Other: "new" } }),
      "administrator",
      "editor",
    ).next;
    const current = first.timelineRows[0]!.statusId;
    const target = first.statuses.find((s) => s.name === "Live")!;
    const keep = planImport(
      first,
      book,
      importOptions.parse({ statuses: { Done: target.id } }),
      "administrator",
      "editor",
    );
    expect(keep.conflicts).toContainEqual(
      expect.objectContaining({
        key: "5-status",
        existing: "Done",
        incoming: "Live",
      }),
    );
    expect(keep.next.timelineRows[0]?.statusId).toBe(current);
    const replace = planImport(
      first,
      book,
      importOptions.parse({
        statuses: { Done: target.id },
        useImported: ["5-status"],
      }),
      "administrator",
      "editor",
    );
    expect(replace.next.timelineRows[0]?.statusId).toBe(target.id);
    expect(
      planImport(
        replace.next,
        book,
        importOptions.parse({}),
        "administrator",
        "editor",
      ).counts.activitiesUpdated,
    ).toBe(0);
  });
  it("keeps Excel reporting observations out of team workload and unique ticket totals", async () => {
    const book = await parseTimeline(await fixture(), "test.xlsx");
    const base = createInitialMockDataset();
    const next = planImport(
      base,
      book,
      importOptions.parse({ projects: { Orchard: "new", Other: "new" } }),
      "administrator",
      "editor",
    ).next;
    const workload = (d: ReportingDataset) =>
      computeTeamWorkload({
        year: 2031,
        month: 1,
        projects: d.projects,
        members: d.teamMembers,
        tasks: d.klaarinTasks,
        entries: d.timelineEntries,
        timeEntries: d.timeEntries,
        capacity: d.settings.workingCapacity,
      });
    expect(workload(next)).toEqual(workload(base));
    expect(next.klaarinTasks).toBe(base.klaarinTasks);
    const metrics = computePortfolioMetrics({
      projects: next.projects,
      rows: next.timelineRows,
      entries: next.timelineEntries,
      tasks: next.klaarinTasks,
      timeEntries: next.timeEntries,
      overrides: next.manualOverrides,
      startDate: "2031-01-01",
      endDate: "2031-01-31",
      months: [{ year: 2031, month: 1 }],
      selectedWeek: "all",
    });
    expect(metrics.uniqueSyncedKlaarinTasks).toBe(0);
    expect(metrics.totalReportedActivities).toBe(3);
  });
  it("lets grouped workbook activities stay separate and replaces historical entries only in scope", async () => {
    const book = await parseTimeline(await fixture(), "test.xlsx");
    const first = planImport(
      emptyWorkspace(),
      book,
      importOptions.parse({ projects: { Orchard: "new", Other: "new" } }),
      "administrator",
      "editor",
    ).next;
    const existing = first.timelineRows[0]!;
    const entry = first.timelineEntries[0]!;
    const legacy = { ...entry, id: "legacy", excel: undefined };
    const manual = { ...legacy, id: "manual", source: "manual" as const };
    const linked = { ...legacy, id: "linked", linkedKlaarinTaskId: "ticket" };
    const outside = {
      ...legacy,
      id: "outside",
      month: 2,
      startDate: "2031-02-01",
      endDate: "2031-02-07",
    };
    const other = {
      ...legacy,
      id: "other",
      projectId: first.projects[1]!.id,
      rowId: first.timelineRows[2]!.id,
    };
    const base = {
      ...first,
      importBatches: [],
      activityGroups: [],
      timelineRows: [
        { ...existing, groupId: null, excelSource: undefined },
        ...first.timelineRows.slice(1),
      ],
      timelineEntries: [legacy, manual, linked, outside, other],
    };
    const merge = planImport(
      base,
      book,
      importOptions.parse({ activities: { "5": existing.id } }),
      "administrator",
      "editor",
    );
    expect(
      merge.conflicts.find((conflict) => conflict.key === "baseline-E5")?.label,
    ).toBe("Orchard / Preparation / UI/UX · January 2031 · Week 1");
    const draft = planImport(
      base,
      book,
      importOptions.parse({ projects: { Other: "skip" }, replace: true }),
      "administrator",
      "editor",
    );
    expect(draft.ambiguous[0]).toMatchObject({
      label: "Orchard / Preparation / UI/UX",
      candidates: [{ id: existing.id }],
    });
    expect(draft.issues).not.toHaveLength(0);
    const plan = planImport(
      base,
      book,
      importOptions.parse({
        projects: { Other: "skip" },
        activities: { "5": "new" },
        replace: true,
      }),
      "administrator",
      "editor",
    );
    expect(plan.issues).toEqual([]);
    expect(plan.counts.cellsRemoved).toBe(1);
    expect(plan.next.timelineRows.find((row) => row.id === existing.id)).toBe(
      base.timelineRows[0],
    );
    expect(plan.next.timelineEntries.filter((value) => !value.excel)).toEqual([
      manual,
      linked,
      outside,
      other,
    ]);
    expect(
      plan.next.timelineEntries.filter((value) => value.excel),
    ).toHaveLength(5);
  });
  it("automatically registers missing projects with empty aliases, reuses them on repeat import, and blocks ambiguous matches", async () => {
    const book = await parseTimeline(await fixture(), "test.xlsx");
    const first = planImport(
      emptyWorkspace(),
      book,
      importOptions.parse({}),
      "administrator",
      "tester",
    );
    expect(first.issues).toEqual([]);
    expect(first.counts.projectsCreated).toBe(2);
    expect(first.counts.projectsMatched).toBe(0);
    expect(first.next.projects.map((p) => p.name)).toEqual(["Orchard", "Other"]);
    for (const p of first.next.projects) {
      expect(p.aliases).toEqual([]);
      expect(p.inMasterTimeline).toBe(true);
      expect(p.primarySource).toBe("excel");
    }

    const repeat = planImport(
      first.next,
      book,
      importOptions.parse({}),
      "administrator",
      "tester",
    );
    expect(repeat.issues).toEqual([]);
    expect(repeat.counts.projectsCreated).toBe(0);
    expect(repeat.counts.projectsMatched).toBe(2);
    expect(repeat.next.projects.map((p) => p.id)).toEqual(
      first.next.projects.map((p) => p.id),
    );

    const ambiguousBase: ReportingDataset = {
      ...emptyWorkspace(),
      projects: [
        { ...first.next.projects[0]!, id: "dup-1", name: "Orchard", code: "ORC1" },
        { ...first.next.projects[0]!, id: "dup-2", name: "Orchard", code: "ORC2" },
      ],
    };
    const ambiguous = planImport(
      ambiguousBase,
      book,
      importOptions.parse({}),
      "administrator",
      "tester",
    );
    expect(ambiguous.issues.some((i) => i.includes("Ambiguous project match"))).toBe(true);
  });
  it("blocks unsupported XML and missing cached formulas before any merge", async () => {
    const zip = await JSZip.loadAsync(await fixture());
    const file = "xl/worksheets/sheet2.xml";
    const xml = await zip.file(file)!.async("string");
    zip.file(
      file,
      xml.replace(/<c r="E5"[^>]*><v>0<\/v>/, '<c r="E5"><f>1+1</f>'),
    );
    await expect(
      parseTimeline(
        await zip.generateAsync({ type: "nodebuffer" }),
        "test.xlsx",
      ),
    ).rejects.toThrow(/cached result/);
    zip.file(
      file,
      xml.replace("<worksheet ", "<!DOCTYPE worksheet><worksheet "),
    );
    await expect(
      parseTimeline(
        await zip.generateAsync({ type: "nodebuffer" }),
        "test.xlsx",
      ),
    ).rejects.toThrow(/declarations/);
  });
});
