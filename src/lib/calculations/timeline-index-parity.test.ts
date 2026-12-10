import { describe, expect, it } from "vitest";
import { createInitialMockDataset } from "@/data/mock-dataset";
import { buildTimelineIndex, computeTimelineCell, makeCellKey } from "@/lib/calculations/timeline";
import { getMonthsInRange } from "@/lib/utils/date";
import type { KlaarinTask, Project, TimelineEntry, TimelineRow, WeekBucketNumber } from "@/types/domain";

describe("buildTimelineIndex optimization parity & scale", () => {
  it("matches cell-by-cell computeTimelineCell output including removed, multi-week, override, and unsorted months", () => {
    const base = createInitialMockDataset();
    const months = [
      ...getMonthsInRange(2026, 11, 2027, 2).reverse(),
    ];

    const extraEntry: TimelineEntry = {
      ...base.timelineEntries[0]!,
      id: "entry-removed-1",
      status: "removed",
      updatedAt: "2026-12-10T01:00:00Z",
    };

    const extraTask: KlaarinTask = {
      ...base.klaarinTasks[0]!,
      id: "kt-removed-1",
      klaarinTaskId: "K-999999",
      status: "removed",
    };

    const entries = [...base.timelineEntries, extraEntry];
    const tasks = [...base.klaarinTasks, extraTask];
    const overrides = base.manualOverrides;

    const index = buildTimelineIndex({
      projects: base.projects,
      rows: base.timelineRows,
      entries,
      tasks,
      overrides,
      months,
      buckets: base.settings.timeline.buckets,
    });

    const overrideMap = new Map(overrides.map((o) => [o.cellKey, o]));
    const weeks: WeekBucketNumber[] = [1, 2, 3, 4];

    for (const project of base.projects) {
      const projectRows = base.timelineRows.filter((r) => r.projectId === project.id);
      for (const row of projectRows) {
        for (const m of months) {
          for (const week of weeks) {
            const key = makeCellKey(project.id, row.id, m.year, m.month, week);
            const expected = computeTimelineCell({
              projectId: project.id,
              rowId: row.id,
              year: m.year,
              month: m.month,
              week,
              entries,
              tasks,
              override: overrideMap.get(key),
              buckets: base.settings.timeline.buckets,
            });
            expect(index.cellsByKey.get(key)).toEqual(expected);
          }
        }
      }
    }
  });

  it("indexes a production-sized 12-project x 114-row x 12-month (5,472 cells) grid rapidly", () => {
    const base = createInitialMockDataset();
    const projects: Project[] = Array.from({ length: 12 }, (_, idx) => ({
      ...base.projects[0]!,
      id: `p-${idx + 1}`,
      name: `Project ${idx + 1}`,
      code: `P${idx + 1}`,
    }));

    const rows: TimelineRow[] = Array.from({ length: 114 }, (_, idx) => {
      const pIdx = idx % projects.length;
      return {
        ...base.timelineRows[0]!,
        id: `r-${idx + 1}`,
        projectId: projects[pIdx]!.id,
        name: `Activity ${idx + 1}`,
        order: idx,
      };
    });

    const entries: TimelineEntry[] = Array.from({ length: 593 }, (_, idx) => {
      const row = rows[idx % rows.length]!;
      const month = (idx % 12) + 1;
      const week = ((idx % 4) + 1) as WeekBucketNumber;
      return {
        ...base.timelineEntries[0]!,
        id: `e-${idx + 1}`,
        projectId: row.projectId,
        rowId: row.id,
        year: 2026,
        month,
        week,
        startDate: `2026-${String(month).padStart(2, "0")}-01`,
        endDate: `2026-${String(month).padStart(2, "0")}-07`,
      };
    });

    const months = getMonthsInRange(2026, 1, 2026, 12);
    const t0 = performance.now();
    const index = buildTimelineIndex({
      projects,
      rows,
      entries,
      tasks: [],
      overrides: [],
      months,
      buckets: base.settings.timeline.buckets,
    });
    const elapsedMs = performance.now() - t0;

    expect(index.cellsByKey.size).toBe(5472);
    expect(elapsedMs).toBeLessThan(250);
  });
});
