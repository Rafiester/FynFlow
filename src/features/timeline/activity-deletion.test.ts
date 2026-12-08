import { describe, expect, it } from "vitest";
import { createInitialMockDataset } from "@/data/mock-dataset";
import {
  createEmptyDeletionSelection,
  getGroupCheckboxState,
  getProjectCheckboxState,
  hierarchicalDeletionImpact,
  toggleActivityDeletion,
  toggleGroupDeletion,
  toggleProjectDeletion,
  toSelectionPayload,
  withoutTimelineHierarchy,
} from "@/features/timeline/activity-deletion";

function createCleanHierarchyDataset() {
  const base = createInitialMockDataset();
  return {
    ...base,
    projects: [
      {
        ...base.projects[0]!,
        id: "proj-clean",
        code: "CLN",
        name: "Clean Excel Project",
        inMasterTimeline: true,
        aliases: ["CLN"],
      },
    ],
    activityGroups: [
      { id: "grp-1", projectId: "proj-clean", name: "Phase 1", order: 1 },
      { id: "grp-2", projectId: "proj-clean", name: "Phase 2", order: 2 },
    ],
    timelineRows: [
      {
        id: "row-1",
        projectId: "proj-clean",
        groupId: "grp-1",
        name: "Kickoff",
        order: 1,
        isAdditionalRequest: false,
        source: "excel" as const,
      },
      {
        id: "row-2",
        projectId: "proj-clean",
        groupId: "grp-1",
        name: "Audit",
        order: 2,
        isAdditionalRequest: false,
        source: "excel" as const,
      },
      {
        id: "row-3",
        projectId: "proj-clean",
        groupId: "grp-2",
        name: "Rollout",
        order: 3,
        isAdditionalRequest: false,
        source: "excel" as const,
      },
      {
        id: "row-standalone",
        projectId: "proj-clean",
        name: "Standalone Review",
        order: 4,
        isAdditionalRequest: false,
        source: "excel" as const,
      },
    ],
    timelineEntries: [
      {
        id: "ent-1",
        projectId: "proj-clean",
        rowId: "row-1",
        source: "excel" as const,
        klaarinTaskId: null,
        linkedKlaarinTaskId: null,
        title: "Kickoff notes",
        year: 2026,
        month: 12,
        week: 1 as const,
        startDate: "2026-12-01",
        endDate: "2026-12-07",
        status: "completed" as const,
        isPlanned: false,
        assigneeId: null,
        estimatedHours: null,
        actualHours: null,
        isAdditionalRequest: false,
        updatedAt: "2026-12-01T09:00:00Z",
      },
    ],
    klaarinTasks: [],
    manualOverrides: [],
    timeEntries: [],
  };
}

describe("Hierarchical Timeline Deletion", () => {
  it("supports project, group, activity, and indeterminate selection states", () => {
    const dataset = createCleanHierarchyDataset();
    let sel = createEmptyDeletionSelection();

    // Selecting project selects all its groups and activities
    sel = toggleProjectDeletion(dataset, sel, "proj-clean");
    expect(getProjectCheckboxState(dataset, sel, "proj-clean")).toEqual({
      checked: true,
      indeterminate: false,
    });
    expect(getGroupCheckboxState(dataset, sel, "grp-1")).toEqual({
      checked: true,
      indeterminate: false,
    });
    expect(sel.groupIds.size).toBe(2);
    expect(sel.activityIds.size).toBe(4);

    // Deselecting one child activity makes its parent group and project indeterminate
    sel = toggleActivityDeletion(sel, dataset.timelineRows[0]!);
    expect(sel.activityIds.has("row-1")).toBe(false);
    expect(getGroupCheckboxState(dataset, sel, "grp-1")).toEqual({
      checked: false,
      indeterminate: true,
    });
    expect(getProjectCheckboxState(dataset, sel, "proj-clean")).toEqual({
      checked: false,
      indeterminate: true,
    });

    // Re-toggling project while indeterminate selects all remaining descendants cleanly
    sel = toggleProjectDeletion(dataset, sel, "proj-clean");
    expect(sel.activityIds.size).toBe(4);
    expect(sel.groupIds.size).toBe(2);
    expect(sel.projectIds.has("proj-clean")).toBe(true);

    // Deselecting project removes all groups & activities
    sel = toggleProjectDeletion(dataset, sel, "proj-clean");
    expect(sel.projectIds.size).toBe(0);
    expect(sel.groupIds.size).toBe(0);
    expect(sel.activityIds.size).toBe(0);

    // Selecting a group selects only its child activities
    sel = toggleGroupDeletion(dataset, sel, "grp-1");
    expect(sel.groupIds.has("grp-1")).toBe(true);
    expect(sel.activityIds.has("row-1")).toBe(true);
    expect(sel.activityIds.has("row-2")).toBe(true);
    expect(sel.activityIds.has("row-3")).toBe(false);
    expect(getProjectCheckboxState(dataset, sel, "proj-clean")).toEqual({
      checked: false,
      indeterminate: true,
    });
  });

  it("removes eligible project hierarchy from Master Timeline while preserving project master data and aliases", () => {
    const dataset = createCleanHierarchyDataset();
    const sel = toggleProjectDeletion(
      dataset,
      createEmptyDeletionSelection(),
      "proj-clean"
    );
    const payload = toSelectionPayload(sel);
    const impact = hierarchicalDeletionImpact(dataset, payload);

    expect(impact.hasBlockers).toBe(false);
    expect(impact.totals).toEqual({
      projects: 1,
      groups: 2,
      activities: 4,
      entries: 1,
      notes: 0,
      comments: 0,
    });

    const next = withoutTimelineHierarchy(dataset, payload);
    expect(next.timelineRows).toHaveLength(0);
    expect(next.activityGroups).toHaveLength(0);
    expect(next.timelineEntries).toHaveLength(0);
    expect(next.projects).toHaveLength(1);
    expect(next.projects[0]?.inMasterTimeline).toBe(false);
    expect(next.projects[0]?.aliases).toEqual(["CLN"]);
  });

  it("removes a selected activity group and its activities while keeping sibling groups, standalone activities, and the project on Master Timeline", () => {
    const dataset = createCleanHierarchyDataset();
    const sel = toggleGroupDeletion(
      dataset,
      createEmptyDeletionSelection(),
      "grp-1"
    );
    const payload = toSelectionPayload(sel);
    const impact = hierarchicalDeletionImpact(dataset, payload);

    expect(impact.hasBlockers).toBe(false);
    expect(impact.totals.projects).toBe(0);
    expect(impact.totals.groups).toBe(1);
    expect(impact.totals.activities).toBe(2);

    const next = withoutTimelineHierarchy(dataset, payload);
    expect(next.projects[0]?.inMasterTimeline).toBe(true);
    expect(next.activityGroups?.map((g) => g.id)).toEqual(["grp-2"]);
    expect(next.timelineRows.map((r) => r.id)).toEqual([
      "row-3",
      "row-standalone",
    ]);
    expect(next.timelineEntries).toHaveLength(0);
  });

  it("blocks deletion when protected Klaarin, time, manual, or override dependencies exist", () => {
    const dataset = createInitialMockDataset();
    const sel = toggleProjectDeletion(
      dataset,
      createEmptyDeletionSelection(),
      "proj-sis"
    );
    const impact = hierarchicalDeletionImpact(
      dataset,
      toSelectionPayload(sel)
    );

    expect(impact.hasBlockers).toBe(true);
    expect(impact.projects[0]?.blockers.length).toBeGreaterThan(0);
    expect(
      impact.activities.some((a) => a.blockers.length > 0)
    ).toBe(true);
  });
});
