import { describe, expect, it } from "vitest";
import { createInitialMockDataset } from "@/data/mock-dataset";
import {
  buildTimelineIndex,
  computePortfolioMetrics,
  computeTimelineCell,
  formatTaskComments,
  makeCellKey,
} from "@/lib/calculations/timeline";
import {
  classifyWorkloadStatus,
  computeTeamWorkload,
  distributeEstimatedHoursAcrossRange,
} from "@/lib/calculations/workload";
import {
  computeOverviewExecutiveSummary,
  computeProjectWorkloadSummary,
} from "@/lib/calculations/project-workload";
import {
  canConfigureIntegrations,
  canEditMasterData,
  canEditTimeline,
  canExportExcel,
  canManageUsers,
  canTriggerSync,
  isReadOnlyViewer,
} from "@/lib/auth/permissions";
import { isValidSupabasePublicConfig } from "@/lib/supabase/client";
import {
  countWorkingDaysInRange,
  dateRangesOverlap,
  getMonthsInRange,
  getNextDailySyncJakarta,
  getWeekBucketBounds,
  getWeekBucketForDay,
} from "@/lib/utils/date";
import {
  migrateDatasetStatuses,
  mockReportingRepository,
} from "@/services/mock/mock-reporting-repository";

describe("Weekly Reporting Bucket & Date Calculations (Asia/Jakarta)", () => {
  it("maps calendar days into centralized W1..W4 buckets", () => {
    expect(getWeekBucketForDay(1)).toBe(1);
    expect(getWeekBucketForDay(7)).toBe(1);
    expect(getWeekBucketForDay(8)).toBe(2);
    expect(getWeekBucketForDay(14)).toBe(2);
    expect(getWeekBucketForDay(15)).toBe(3);
    expect(getWeekBucketForDay(21)).toBe(3);
    expect(getWeekBucketForDay(22)).toBe(4);
    expect(getWeekBucketForDay(31)).toBe(4);
  });

  it("caps W4 end date to exact end of month (including Feb and Dec)", () => {
    const decW4 = getWeekBucketBounds(2026, 12, 4);
    expect(decW4.startDate).toBe("2026-12-22");
    expect(decW4.endDate).toBe("2026-12-31");

    const febW4 = getWeekBucketBounds(2027, 2, 4);
    expect(febW4.startDate).toBe("2027-02-22");
    expect(febW4.endDate).toBe("2027-02-28");

    const leapFebW4 = getWeekBucketBounds(2028, 2, 4);
    expect(leapFebW4.endDate).toBe("2028-02-29");
  });

  it("calculates working days from real calendar days and configured holidays", () => {
    const capacity = {
      hoursPerDay: 7,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [{ date: "2026-12-25", name: "Christmas Day" }],
      timezone: "Asia/Jakarta",
    };

    // Dec 2026 W4 (Dec 22 Tue – Dec 31 Thu) has 8 weekdays minus Dec 25 holiday = 7 working days (not fixed 5)
    expect(countWorkingDaysInRange("2026-12-22", "2026-12-31", capacity)).toBe(7);
    // Full December 2026 has 23 weekdays minus Dec 25 = 22 working days
    expect(countWorkingDaysInRange("2026-12-01", "2026-12-31", capacity)).toBe(22);
  });

  it("computes the next daily 09:00 WIB (02:00 UTC) scheduled sync timestamp including weekends", () => {
    // 08:30 WIB on 2026-12-07 (01:30 UTC) -> same day 09:00 WIB (02:00 UTC)
    expect(getNextDailySyncJakarta(new Date("2026-12-07T01:30:00Z"))).toBe(
      "2026-12-07T02:00:00.000Z"
    );
    // 09:30 WIB on 2026-12-07 (02:30 UTC) -> next day 09:00 WIB (02:00 UTC)
    expect(getNextDailySyncJakarta(new Date("2026-12-07T02:30:00Z"))).toBe(
      "2026-12-08T02:00:00.000Z"
    );
    // Saturday 10:00 WIB -> Sunday 09:00 WIB (runs on weekends)
    expect(getNextDailySyncJakarta(new Date("2026-12-12T03:00:00Z"))).toBe(
      "2026-12-13T02:00:00.000Z"
    );
  });

  it("detects overlapping date ranges accurately", () => {
    expect(
      dateRangesOverlap("2026-12-04", "2026-12-10", "2026-12-01", "2026-12-07")
    ).toBe(true);
    expect(
      dateRangesOverlap("2026-12-04", "2026-12-10", "2026-12-08", "2026-12-14")
    ).toBe(true);
    expect(
      dateRangesOverlap("2026-12-01", "2026-12-07", "2026-12-08", "2026-12-14")
    ).toBe(false);
  });
});

describe("Master Timeline Cell, Override, Deduplication & Subtotals", () => {
  it("preserves verbatim Klaarin task titles without rewriting", () => {
    const dataset = createInitialMockDataset();
    const task = dataset.klaarinTasks.find((t) => t.klaarinTaskId === "DEMO-1001")!;
    const comments = formatTaskComments([task]);
    expect(comments).toEqual([
      "1. Fix Search Padding & Add Category and Type Filters on Dealer Page",
    ]);
  });

  it("preserves underlying source counts under manual overrides and protects them on simulated sync", () => {
    const initial = createInitialMockDataset();
    const cellKey = makeCellKey("proj-sis", "row-sis-maint", 2026, 12, 1);

    const indexBefore = buildTimelineIndex({
      projects: initial.projects,
      rows: initial.timelineRows,
      entries: initial.timelineEntries,
      tasks: initial.klaarinTasks,
      overrides: initial.manualOverrides,
      months: [{ year: 2026, month: 12 }],
    });

    const cellBefore = indexBefore.cellsByKey.get(cellKey)!;
    // SIS Maintenance Dec W1 has 2 synced Klaarin tasks + 1 Excel carryover = baseCount 3, overridden to 4
    expect(cellBefore.syncedCount).toBe(2);
    expect(cellBefore.historicalCount).toBe(1);
    expect(cellBefore.baseCount).toBe(3);
    expect(cellBefore.hasManualOverride).toBe(true);
    expect(cellBefore.finalCount).toBe(4);
    expect(cellBefore.visualTone).toBe("override");

    // Simulated global manual sync targets enabled projects & preserves overrides
    const { dataset: afterSync, log } = mockReportingRepository.simulateSync(initial);
    expect(log.trigger).toBe("manual");
    expect(log.newTasks + log.updatedTasks + log.unchangedTasks).toBe(
      log.tasksProcessed
    );
    expect(log.overridesPreserved).toBeGreaterThanOrEqual(2);

    // Single-project manual sync targets only the selected project (even if daily autoSync is paused)
    const { log: klmLog } = mockReportingRepository.simulateSync(
      afterSync,
      "proj-klm"
    );
    expect(klmLog.projectId).toBe("proj-klm");
    expect(klmLog.tasksProcessed).toBe(2);
    const indexAfterSync = buildTimelineIndex({
      projects: afterSync.projects,
      rows: afterSync.timelineRows,
      entries: afterSync.timelineEntries,
      tasks: afterSync.klaarinTasks,
      overrides: afterSync.manualOverrides,
      months: [{ year: 2026, month: 12 }],
    });
    expect(indexAfterSync.cellsByKey.get(cellKey)!.finalCount).toBe(4);

    // Resetting override restores exact source count (3)
    const afterReset = mockReportingRepository.resetManualOverride(
      afterSync,
      cellKey
    );
    const indexAfterReset = buildTimelineIndex({
      projects: afterReset.projects,
      rows: afterReset.timelineRows,
      entries: afterReset.timelineEntries,
      tasks: afterReset.klaarinTasks,
      overrides: afterReset.manualOverrides,
      months: [{ year: 2026, month: 12 }],
    });
    const resetCell = indexAfterReset.cellsByKey.get(cellKey)!;
    expect(resetCell.hasManualOverride).toBe(false);
    expect(resetCell.finalCount).toBe(3);
  });

  it("saves rich text comments independently of numeric counts, survives sync, and restores cleanly", () => {
    const initial = createInitialMockDataset();
    const cellKey = makeCellKey("proj-sis", "row-sis-web", 2026, 12, 1);

    const afterComment = mockReportingRepository.saveCommentOverride(initial, {
      projectId: "proj-sis",
      rowId: "row-sis-web",
      year: 2026,
      month: 12,
      week: 1,
      plainText: "Updated formatted executive note",
      commentJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Updated formatted executive note" }],
          },
        ],
      },
      commentHtml: "<p><strong>Updated</strong> formatted executive note</p><script>alert(1)</script>",
      sourceSnapshot: "1. Fix Search Padding & Add Category and Type Filters on Dealer Page",
    });

    const cellAfterComment = computeTimelineCell({
      projectId: "proj-sis",
      rowId: "row-sis-web",
      year: 2026,
      month: 12,
      week: 1,
      entries: afterComment.timelineEntries,
      tasks: afterComment.klaarinTasks,
      override: afterComment.manualOverrides.find((o) => o.cellKey === cellKey),
    });

    expect(cellAfterComment.hasCommentOverride).toBe(true);
    expect(cellAfterComment.hasManualOverride).toBe(false);
    expect(cellAfterComment.finalCount).toBe(cellAfterComment.baseCount);
    expect(cellAfterComment.commentHtml).not.toContain("<script>");
    expect(cellAfterComment.manualComment).toBe("Updated formatted executive note");

    // Simulated sync preserves customized comment
    const { dataset: afterSync } = mockReportingRepository.simulateSync(afterComment);
    const syncedOverride = afterSync.manualOverrides.find((o) => o.cellKey === cellKey);
    expect(syncedOverride?.hasCommentOverride).toBe(true);
    expect(syncedOverride?.manualComment).toBe("Updated formatted executive note");

    // Restoring original comment clears comment override without touching other records
    const afterRestore = mockReportingRepository.restoreOriginalComment(afterSync, cellKey);
    expect(afterRestore.manualOverrides.find((o) => o.cellKey === cellKey)).toBeUndefined();
  });

  it("saves activity count and rich text comment simultaneously while allowing independent restoration", () => {
    const initial = createInitialMockDataset();
    const cellKey = makeCellKey("proj-sis", "row-sis-web", 2026, 12, 1);

    const edited = mockReportingRepository.saveTimelineCellEdit(initial, {
      projectId: "proj-sis",
      rowId: "row-sis-web",
      year: 2026,
      month: 12,
      week: 1,
      overriddenCount: 4,
      isLocked: true,
      comment: {
        plainText: "Consolidated executive comment",
        commentJson: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Consolidated executive comment" }],
            },
          ],
        },
        commentHtml: "<p><strong>Consolidated</strong> executive comment</p>",
        sourceSnapshot: "1. Fix Search Padding & Add Category and Type Filters on Dealer Page",
      },
    });

    const cellAfterEdit = computeTimelineCell({
      projectId: "proj-sis",
      rowId: "row-sis-web",
      year: 2026,
      month: 12,
      week: 1,
      entries: edited.timelineEntries,
      tasks: edited.klaarinTasks,
      override: edited.manualOverrides.find((o) => o.cellKey === cellKey),
    });

    expect(cellAfterEdit.finalCount).toBe(4);
    expect(cellAfterEdit.hasManualOverride).toBe(true);
    expect(cellAfterEdit.hasCommentOverride).toBe(true);
    expect(cellAfterEdit.isLocked).toBe(true);

    // Restoring count only keeps the customized comment and lock intact
    const afterRestoreCount = mockReportingRepository.restoreCountOverride(edited, cellKey);
    const cellAfterRestoreCount = computeTimelineCell({
      projectId: "proj-sis",
      rowId: "row-sis-web",
      year: 2026,
      month: 12,
      week: 1,
      entries: afterRestoreCount.timelineEntries,
      tasks: afterRestoreCount.klaarinTasks,
      override: afterRestoreCount.manualOverrides.find((o) => o.cellKey === cellKey),
    });

    expect(cellAfterRestoreCount.finalCount).toBe(cellAfterRestoreCount.baseCount);
    expect(cellAfterRestoreCount.hasManualOverride).toBe(false);
    expect(cellAfterRestoreCount.hasCommentOverride).toBe(true);
    expect(cellAfterRestoreCount.manualComment).toBe("Consolidated executive comment");
    expect(cellAfterRestoreCount.isLocked).toBe(true);
  });

  it("creates standalone projects with empty timelines, prevents duplicates, and excludes archived projects from sync", () => {
    const initial = createInitialMockDataset();
    const afterCreate = mockReportingRepository.createProject(initial, {
      name: "Corporate Portal Refresh",
    });

    expect(afterCreate.projects.length).toBe(initial.projects.length + 1);
    const created = afterCreate.projects.find(
      (p) => p.name === "Corporate Portal Refresh"
    )!;
    expect(created.klaarinProjectId).toBeNull();
    expect(created.isArchived).toBe(false);
    // New project starts with zero predefined activity rows
    expect(
      afterCreate.timelineRows.filter((r) => r.projectId === created.id)
    ).toHaveLength(0);

    // Duplicate project name (case-insensitive) is rejected
    const afterDup = mockReportingRepository.createProject(afterCreate, {
      name: "  corporate portal refresh ",
    });
    expect(afterDup.projects.length).toBe(afterCreate.projects.length);

    // Rename & Archive/Restore preserve records and exclude archived project from sync
    const afterRename = mockReportingRepository.renameProject(
      afterCreate,
      created.id,
      "Corporate Portal v2"
    );
    expect(
      afterRename.projects.find((p) => p.id === created.id)?.name
    ).toBe("Corporate Portal v2");

    const afterArchive = mockReportingRepository.archiveProject(
      afterRename,
      "proj-sis"
    );
    expect(
      afterArchive.projects.find((p) => p.id === "proj-sis")?.isArchived
    ).toBe(true);

    // Global sync skips archived proj-sis (previously 46 tasks across 8 enabled projects -> 37 tasks)
    const { log } = mockReportingRepository.simulateSync(afterArchive);
    expect(log.tasksProcessed).toBeLessThan(46);

    const afterRestore = mockReportingRepository.restoreProject(
      afterArchive,
      "proj-sis"
    );
    expect(
      afterRestore.projects.find((p) => p.id === "proj-sis")?.isArchived
    ).toBe(false);
  });

  it("prevents double-counting when an Excel/manual entry is explicitly linked to a Klaarin ticket", () => {
    const dataset = createInitialMockDataset();
    const cellKey = makeCellKey("proj-sis", "row-sis-maint", 2026, 12, 1);

    // Remove override so we test base count directly
    const clean = mockReportingRepository.resetManualOverride(dataset, cellKey);
    const beforeLink = computeTimelineCell({
      projectId: "proj-sis",
      rowId: "row-sis-maint",
      year: 2026,
      month: 12,
      week: 1,
      entries: clean.timelineEntries,
      tasks: clean.klaarinTasks,
    });
    expect(beforeLink.baseCount).toBe(3);

    // Explicitly link ent-xl-5 to DEMO-1002 (which is already in this cell)
    const afterLinkDataset = mockReportingRepository.linkEntryToTask(
      clean,
      "ent-xl-5",
      "DEMO-1002"
    );
    const afterLink = computeTimelineCell({
      projectId: "proj-sis",
      rowId: "row-sis-maint",
      year: 2026,
      month: 12,
      week: 1,
      entries: afterLinkDataset.timelineEntries,
      tasks: afterLinkDataset.klaarinTasks,
    });
    expect(afterLink.baseCount).toBe(2);
    expect(afterLink.historicalCount).toBe(0);
    expect(afterLink.syncedCount).toBe(2);
  });

  it("distinguishes unique Klaarin tasks from weekly activity occurrences for multi-week tasks", () => {
    const dataset = createInitialMockDataset();
    const sisOnly = dataset.projects.filter((p) => p.id === "proj-sis");
    const metrics = computePortfolioMetrics({
      projects: sisOnly,
      rows: dataset.timelineRows,
      entries: dataset.timelineEntries,
      tasks: dataset.klaarinTasks,
      timeEntries: dataset.timeEntries,
      overrides: [],
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      months: [{ year: 2026, month: 12 }],
      selectedWeek: "all",
    });

    // Several SIS tasks span across W1–W2 and W2–W3, so weekly occurrences exceed unique task count
    expect(metrics.totalReportedActivities).toBeGreaterThan(
      metrics.uniqueSyncedKlaarinTasks
    );
  });
});

describe("Cross-Project Team Workload Calculations", () => {
  it("distributes multi-week estimated effort proportionally across actual working days", () => {
    const capacity = {
      hoursPerDay: 7,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [],
      timezone: "Asia/Jakarta",
    };

    // Task runs Dec 4 (Fri) to Dec 10 (Thu) = 5 working days (1 in W1, 4 in W2), 10h total
    const w1Hours = distributeEstimatedHoursAcrossRange(
      "2026-12-04",
      "2026-12-10",
      10,
      "2026-12-01",
      "2026-12-07",
      capacity
    );
    const w2Hours = distributeEstimatedHoursAcrossRange(
      "2026-12-04",
      "2026-12-10",
      10,
      "2026-12-08",
      "2026-12-14",
      capacity
    );

    expect(w1Hours).toBeCloseTo(4, 5); // Dec 4 (Fri) + Dec 7 (Mon) = 2 working days in W1 => 4h
    expect(w2Hours).toBeCloseTo(6, 5); // Dec 8, 9, 10 = 3 working days in W2 => 6h
    expect(w1Hours + w2Hours).toBeCloseTo(10, 5);
  });

  it("keeps estimated hours separate from actual tracked hours and counts unestimated tasks without coercing to 0h", () => {
    const dataset = createInitialMockDataset();
    const report = computeTeamWorkload({
      year: 2026,
      month: 12,
      members: dataset.teamMembers,
      projects: dataset.projects,
      tasks: dataset.klaarinTasks,
      entries: dataset.timelineEntries,
      timeEntries: dataset.timeEntries,
      capacity: dataset.settings.workingCapacity,
    });

    // Dec 2026 has 22 working days * 7h = 154h per member
    const doni = report.members.find((m) => m.member.id === "tm-doni")!;
    expect(doni.availableCapacityHours).toBe(154);
    expect(doni.estimatedAssignedHours).toBeGreaterThan(0);
    expect(doni.actualRecordedHours).toBeGreaterThan(0);
    // Remaining planned capacity is strictly capacity minus estimated (not actual + estimated)
    expect(doni.remainingPlannedCapacityHours).toBeCloseTo(
      doni.availableCapacityHours - doni.estimatedAssignedHours,
      1
    );
    expect(report.tasksWithoutEstimatesCount).toBeGreaterThan(0);
  });

  it("classifies workload using neutral labels and never equates missing data with idleness", () => {
    expect(
      classifyWorkloadStatus({
        availableCapacityHours: 154,
        estimatedAssignedHours: 0,
        actualRecordedHours: 0,
        unestimatedTaskCount: 2,
        activeTaskCount: 2,
      })
    ).toBe("Insufficient Data");

    expect(
      classifyWorkloadStatus({
        availableCapacityHours: 154,
        estimatedAssignedHours: 165,
        actualRecordedHours: 120,
        unestimatedTaskCount: 0,
        activeTaskCount: 4,
      })
    ).toBe("Potential Overallocation");
  });
});

describe("Master Timeline Project Membership", () => {
  it("keeps newly created Settings projects out of Master Timeline until explicitly added, reuses IDs, and preserves data on removal", () => {
    const initial = createInitialMockDataset();
    const createdDataset = mockReportingRepository.createProject(initial, {
      code: "NSP",
      name: "New Settings Project",
      department: "IT Department",
      status: "active",
      klaarinProjectId: null,
      syncStartDate: null,
      defaultRows: ["Maintenance"],
    });

    const createdProject = createdDataset.projects.find(
      (p) => p.name === "New Settings Project"
    );
    expect(createdProject).toBeDefined();
    expect(createdProject?.inMasterTimeline).toBe(false);

    // Adding the existing project reuses its internal project ID and avoids duplicate entries
    const addedDataset = mockReportingRepository.addProjectToTimeline(
      createdDataset,
      createdProject!.id
    );
    const matchingAfterAdd = addedDataset.projects.filter(
      (p) => p.id === createdProject!.id
    );
    expect(matchingAfterAdd).toHaveLength(1);
    expect(matchingAfterAdd[0]?.inMasterTimeline).toBe(true);

    // Re-adding an already-included project is a no-op
    const duplicateAddDataset = mockReportingRepository.addProjectToTimeline(
      addedDataset,
      createdProject!.id
    );
    expect(duplicateAddDataset).toBe(addedDataset);

    // Removing an existing project from Master Timeline preserves rows, entries, tasks, overrides, timeEntries, and integrations
    const sisRowsBefore = initial.timelineRows.filter(
      (r) => r.projectId === "proj-sis"
    ).length;
    const sisEntriesBefore = initial.timelineEntries.filter(
      (e) => e.projectId === "proj-sis"
    ).length;
    const sisTasksBefore = initial.klaarinTasks.filter(
      (t) => t.projectId === "proj-sis"
    ).length;
    const sisOverridesBefore = initial.manualOverrides.filter(
      (o) => o.projectId === "proj-sis"
    ).length;
    const sisTimeEntriesBefore = initial.timeEntries.filter(
      (t) => t.projectId === "proj-sis"
    ).length;
    const sisIntegrationsBefore = initial.integrations.filter(
      (i) => i.projectId === "proj-sis"
    ).length;

    const removedDataset = mockReportingRepository.removeProjectFromTimeline(
      initial,
      "proj-sis"
    );
    const sisAfterRemove = removedDataset.projects.find(
      (p) => p.id === "proj-sis"
    );
    expect(sisAfterRemove).toBeDefined();
    expect(sisAfterRemove?.inMasterTimeline).toBe(false);
    expect(
      removedDataset.timelineRows.filter((r) => r.projectId === "proj-sis")
    ).toHaveLength(sisRowsBefore);
    expect(
      removedDataset.timelineEntries.filter((e) => e.projectId === "proj-sis")
    ).toHaveLength(sisEntriesBefore);
    expect(
      removedDataset.klaarinTasks.filter((t) => t.projectId === "proj-sis")
    ).toHaveLength(sisTasksBefore);
    expect(
      removedDataset.manualOverrides.filter((o) => o.projectId === "proj-sis")
    ).toHaveLength(sisOverridesBefore);
    expect(
      removedDataset.timeEntries.filter((t) => t.projectId === "proj-sis")
    ).toHaveLength(sisTimeEntriesBefore);
    expect(
      removedDataset.integrations.filter((i) => i.projectId === "proj-sis")
    ).toHaveLength(sisIntegrationsBefore);

    // Re-adding restores it to Master Timeline with the same ID and intact data
    const readdedDataset = mockReportingRepository.addProjectToTimeline(
      removedDataset,
      "proj-sis"
    );
    expect(
      readdedDataset.projects.find((p) => p.id === "proj-sis")?.inMasterTimeline
    ).toBe(true);
  });

  it("persists activity row reporting status by stable ID independently of Klaarin sync and supports dynamic status CRUD & migration", () => {
    const initial = createInitialMockDataset();
    expect(initial.statuses.map((s) => [s.name, s.colorHex])).toEqual([
      ["Not Started", "#71717A"],
      ["On Progress", "#2563EB"],
      ["Staging", "#9333EA"],
      ["Live", "#15803D"],
      ["Pending", "#DC2626"],
    ]);

    const initialRow = initial.timelineRows.find(
      (r) => r.id === "row-sis-maint"
    );
    expect(initialRow?.statusId).toBeUndefined();

    // Assign status by ID
    const updated = mockReportingRepository.updateTimelineRowStatus(
      initial,
      "row-sis-maint",
      "status-staging"
    );
    expect(
      updated.timelineRows.find((r) => r.id === "row-sis-maint")?.statusId
    ).toBe("status-staging");

    // Rename & recolor status -> existing reference keeps pointing to same stable ID
    const renamed = mockReportingRepository.updateStatus(
      updated,
      "status-staging",
      { name: "QA Staging", colorHex: "#7C3AED" }
    );
    expect(
      renamed.timelineRows.find((r) => r.id === "row-sis-maint")?.statusId
    ).toBe("status-staging");
    expect(
      renamed.statuses.find((s) => s.id === "status-staging")?.name
    ).toBe("QA Staging");

    // Create, reorder, archive, and restore
    const created = mockReportingRepository.createStatus(renamed, {
      name: "Blocked",
      colorHex: "#D97706",
    });
    const blocked = created.statuses.find((s) => s.name === "Blocked");
    expect(blocked).toBeDefined();

    const archived = mockReportingRepository.archiveStatus(
      created,
      "status-staging"
    );
    expect(
      archived.statuses.find((s) => s.id === "status-staging")?.isArchived
    ).toBe(true);
    // Existing row still retains its reference
    expect(
      archived.timelineRows.find((r) => r.id === "row-sis-maint")?.statusId
    ).toBe("status-staging");

    // Simulated Klaarin sync must never overwrite manually selected reporting status
    const { dataset: syncedDataset } = mockReportingRepository.simulateSync(
      archived,
      "proj-sis"
    );
    expect(
      syncedDataset.timelineRows.find((r) => r.id === "row-sis-maint")?.statusId
    ).toBe("status-staging");

    // Legacy status migration: Completed -> Live, Approval -> unselected + historicalStatus
    const legacyDataset = {
      ...initial,
      statuses: [],
      timelineRows: initial.timelineRows.map((r, idx) =>
        idx === 0
          ? { ...r, status: "Completed" }
          : idx === 1
            ? { ...r, status: "Approval" }
            : r
      ),
    };
    const migrated = migrateDatasetStatuses(legacyDataset);
    expect(migrated.statuses).toHaveLength(5);
    expect(migrated.timelineRows[0]?.statusId).toBe("status-live");
    expect(migrated.timelineRows[1]?.statusId).toBeNull();
    expect(migrated.timelineRows[1]?.historicalStatus).toBe("Approval");
  });

  it("reorders activity rows strictly within their project, rejects cross-project moves, and survives Klaarin sync", () => {
    const initial = createInitialMockDataset();
    const sisRows = initial.timelineRows
      .filter((r) => r.projectId === "proj-sis")
      .sort((a, b) => a.order - b.order);
    const reversedIds = [...sisRows].reverse().map((r) => r.id);

    const reordered = mockReportingRepository.reorderTimelineRows(initial, {
      "proj-sis": reversedIds,
    });
    const sisAfter = reordered.timelineRows
      .filter((r) => r.projectId === "proj-sis")
      .sort((a, b) => a.order - b.order);
    expect(sisAfter.map((r) => r.id)).toEqual(reversedIds);

    // Strict project boundary: passing a row ID from another project must be rejected
    const swiRow = initial.timelineRows.find((r) => r.projectId === "proj-swi");
    expect(swiRow).toBeDefined();
    const rejected = mockReportingRepository.reorderTimelineRows(reordered, {
      "proj-sis": [...reversedIds, swiRow!.id],
    });
    expect(rejected).toBe(reordered);

    // Klaarin sync must preserve manually configured activity ordering
    const { dataset: synced } = mockReportingRepository.simulateSync(
      reordered,
      "proj-sis"
    );
    const sisAfterSync = synced.timelineRows
      .filter((r) => r.projectId === "proj-sis")
      .sort((a, b) => a.order - b.order);
    expect(sisAfterSync.map((r) => r.id)).toEqual(reversedIds);
  });
});

describe("Weekly Project Workload Summary (Klaarin Exclusive)", () => {
  it("counts multi-week tasks in each overlapped week, deduplicates unique monthly/period tasks, excludes cancelled/unscheduled, and flags missing coverage", () => {
    const dataset = createInitialMockDataset();
    const months = getMonthsInRange(2026, 11, 2026, 12);
    const sisProject = dataset.projects.find((p) => p.id === "proj-sis")!;
    const standaloneProject = {
      ...sisProject,
      id: "proj-standalone-test",
      code: "STD",
      name: "Standalone Legacy Project",
      integrationMode: "standalone" as const,
      klaarinProjectId: null,
      syncStartDate: null,
    };

    const sampleTasks = [
      // Multi-week task Dec 3..Dec 16 -> overlaps Dec W1, W2, W3 (3 weekly occurrences, 1 unique monthly task)
      {
        id: "t-1",
        klaarinTaskId: "KLR-9001",
        klaarinProjectId: 101,
        projectId: "proj-sis",
        rowId: "row-sis-maint",
        title: "Multi-week migration",
        assigneeId: "tm-1",
        status: "completed" as const,
        startDate: "2026-12-03",
        deadline: "2026-12-16",
        estimatedHours: 20,
        actualHours: 18,
        taskUrl: "https://klaarin.example/tasks/9001",
        tags: [],
        category: "Maintenance",
        timelineId: null,
        isAdditionalRequest: false,
        updatedAt: "2026-12-07T09:00:00+07:00",
      },
      // Removed/cancelled task -> must be excluded
      {
        id: "t-2",
        klaarinTaskId: "KLR-9002",
        klaarinProjectId: 101,
        projectId: "proj-sis",
        rowId: "row-sis-maint",
        title: "Removed item",
        assigneeId: "tm-1",
        status: "removed" as const,
        startDate: "2026-12-05",
        deadline: "2026-12-06",
        estimatedHours: 8,
        actualHours: null,
        taskUrl: "",
        tags: [],
        category: "Maintenance",
        timelineId: null,
        isAdditionalRequest: false,
        updatedAt: "2026-12-07T09:00:00+07:00",
      },
      // Unscheduled task -> counted in unscheduledTaskCount, not assigned arbitrary week
      {
        id: "t-3",
        klaarinTaskId: "KLR-9003",
        klaarinProjectId: 101,
        projectId: "proj-sis",
        rowId: "row-sis-maint",
        title: "Unscheduled backlog item",
        assigneeId: null,
        status: "planned" as const,
        startDate: "",
        deadline: "",
        estimatedHours: null,
        actualHours: null,
        taskUrl: "",
        tags: [],
        category: "Maintenance",
        timelineId: null,
        isAdditionalRequest: false,
        updatedAt: "2026-12-07T09:00:00+07:00",
      },
    ];

    const summary = computeProjectWorkloadSummary({
      projects: [sisProject, standaloneProject],
      integrations: dataset.integrations,
      tasks: sampleTasks,
      timeEntries: [],
      months,
      capacity: dataset.settings.workingCapacity,
    });

    const sisRow = summary.rows.find((r) => r.project.id === "proj-sis")!;
    const stdRow = summary.rows.find(
      (r) => r.project.id === "proj-standalone-test"
    )!;

    // Nov 2026 is before SIS syncStartDate (2026-12-01) with 0 tasks -> unavailable coverage (null)
    expect(sisRow.weeklyCells.get("2026-11-W1")?.hasCoverage).toBe(false);
    expect(sisRow.weeklyCells.get("2026-11-W1")?.taskCount).toBeNull();

    // Dec W1, W2, W3 each count KLR-9001 once; W4 has confirmed 0
    expect(sisRow.weeklyCells.get("2026-12-W1")?.taskCount).toBe(1);
    expect(sisRow.weeklyCells.get("2026-12-W2")?.taskCount).toBe(1);
    expect(sisRow.weeklyCells.get("2026-12-W3")?.taskCount).toBe(1);
    expect(sisRow.weeklyCells.get("2026-12-W4")?.taskCount).toBe(0);

    // Weekly occurrence total = 3, Unique monthly & period total = 1
    expect(sisRow.weeklyOccurrenceTotal).toBe(3);
    expect(sisRow.monthlyCells.get("2026-12")?.taskCount).toBe(1);
    expect(sisRow.uniquePeriodTaskTotal).toBe(1);

    // Estimated hours distributed across W1..W3 sum to 20h (never 60h!)
    const w1h = sisRow.weeklyCells.get("2026-12-W1")?.estimatedHours ?? 0;
    const w2h = sisRow.weeklyCells.get("2026-12-W2")?.estimatedHours ?? 0;
    const w3h = sisRow.weeklyCells.get("2026-12-W3")?.estimatedHours ?? 0;
    expect(Math.round(w1h + w2h + w3h)).toBe(20);
    expect(sisRow.estimatedHoursTotal).toBe(20);

    // Unscheduled task tracked separately
    expect(sisRow.unscheduledTaskCount).toBe(1);

    // Standalone project displays unavailable coverage (null) and flags incomplete coverage
    expect(stdRow.weeklyOccurrenceTotal).toBeNull();
    expect(stdRow.uniquePeriodTaskTotal).toBeNull();
    expect(summary.hasIncompleteCoverage).toBe(true);
  });

  it("computes Overview executive KPIs and Activity Status distribution from shared repositories", () => {
    let dataset = createInitialMockDataset();
    dataset = mockReportingRepository.updateTimelineRowStatus(
      dataset,
      "row-sis-maint",
      "status-on-progress"
    );
    dataset = mockReportingRepository.updateTimelineRowStatus(
      dataset,
      "row-sis-rep",
      "status-pending"
    );

    const months = getMonthsInRange(2026, 12, 2026, 12);
    const sisOnly = dataset.projects.filter((p) => p.id === "proj-sis");
    const workloadSummary = computeProjectWorkloadSummary({
      projects: sisOnly,
      integrations: dataset.integrations,
      tasks: dataset.klaarinTasks,
      timeEntries: dataset.timeEntries,
      months,
      capacity: dataset.settings.workingCapacity,
    });

    const exec = computeOverviewExecutiveSummary({
      projects: sisOnly,
      timelineRows: dataset.timelineRows,
      timelineEntries: dataset.timelineEntries,
      klaarinTasks: dataset.klaarinTasks,
      manualOverrides: dataset.manualOverrides,
      statuses: dataset.statuses,
      months,
      workloadSummary,
    });

    expect(exec.totalProjects).toBe(1);
    expect(exec.totalTasks).toBe(workloadSummary.portfolioUniquePeriodTaskTotal);
    expect(exec.totalActivities).toBeGreaterThan(0);
    expect(exec.additionalRequests).toBeGreaterThanOrEqual(0);
    expect(exec.onProgressCount).toBe(1);
    expect(exec.pendingCount).toBe(1);

    const sumStatusCounts = exec.statusDistribution.reduce(
      (sum, item) => sum + item.count,
      0
    );
    expect(sumStatusCounts).toBe(exec.totalStatusRows);
    expect(
      exec.statusDistribution.some((item) => item.id === "unassigned" && item.count > 0)
    ).toBe(true);
  });

  it("enforces RBAC role permissions and rejects placeholder Supabase credentials", () => {
    expect(canManageUsers("administrator")).toBe(true);
    expect(canManageUsers("project_manager")).toBe(false);
    expect(canManageUsers("management_viewer")).toBe(false);

    expect(canEditMasterData("administrator")).toBe(true);
    expect(canEditMasterData("project_manager")).toBe(false);
    expect(canConfigureIntegrations("administrator")).toBe(true);
    expect(canConfigureIntegrations("project_manager")).toBe(false);

    expect(canEditTimeline("administrator")).toBe(true);
    expect(canEditTimeline("project_manager")).toBe(true);
    expect(canEditTimeline("management_viewer")).toBe(false);

    expect(canTriggerSync("project_manager")).toBe(true);
    expect(canTriggerSync("management_viewer")).toBe(false);

    expect(canExportExcel("management_viewer")).toBe(true);
    expect(isReadOnlyViewer("management_viewer")).toBe(true);

    // Env config validation rejects placeholder strings from .env.example
    expect(
      isValidSupabasePublicConfig(
        "https://your-project-ref.supabase.co",
        "sb_publishable_replace_me"
      )
    ).toBe(false);
    expect(
      isValidSupabasePublicConfig(
        "https://realproj.supabase.co",
        "sb_publishable_abc123"
      )
    ).toBe(true);
  });

  it("saves, preserves during Klaarin sync, and clears activity notes independently from cell comments and statuses", () => {
    let dataset = createInitialMockDataset();
    const initialRow = dataset.timelineRows.find(
      (r) => r.id === "row-sis-maint"
    )!;
    const initialStatusId = initialRow.statusId;
    const initialOverrideCount = dataset.manualOverrides.length;

    dataset = mockReportingRepository.saveTimelineRowNotes(dataset, {
      rowId: "row-sis-maint",
      plainText: "Coordinate weekly DNS failover\n1. Verify primary record",
      notesJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Coordinate weekly DNS failover" }],
          },
        ],
      },
      notesHtml: "<p>Coordinate weekly <strong>DNS</strong> failover</p>",
      updatedBy: "Alex Rivera",
    });

    const afterSave = dataset.timelineRows.find(
      (r) => r.id === "row-sis-maint"
    )!;
    expect(afterSave.notes).toContain("Coordinate weekly DNS failover");
    expect(afterSave.notesHtml).toContain("<strong>DNS</strong>");
    expect(afterSave.notesUpdatedBy).toBe("Alex Rivera");
    expect(afterSave.notesUpdatedAt).toBeTruthy();
    expect(afterSave.statusId).toBe(initialStatusId);
    expect(dataset.manualOverrides.length).toBe(initialOverrideCount);

    // Klaarin sync preserves activity notes untouched
    const synced = mockReportingRepository.simulateSync(dataset, "proj-sis");
    const afterSync = synced.dataset.timelineRows.find(
      (r) => r.id === "row-sis-maint"
    )!;
    expect(afterSync.notes).toBe(afterSave.notes);
    expect(afterSync.notesJson).toEqual(afterSave.notesJson);

    // Whitespace-only save clears notes cleanly
    const cleared = mockReportingRepository.saveTimelineRowNotes(
      synced.dataset,
      {
        rowId: "row-sis-maint",
        plainText: "   \n  ",
        notesJson: { type: "doc", content: [{ type: "paragraph" }] },
        notesHtml: "<p></p>",
        updatedBy: "Alex Rivera",
      }
    );
    const afterClear = cleared.timelineRows.find(
      (r) => r.id === "row-sis-maint"
    )!;
    expect(afterClear.notes).toBeNull();
    expect(afterClear.notesJson).toBeNull();
    expect(afterClear.notesHtml).toBeNull();
  });
});
