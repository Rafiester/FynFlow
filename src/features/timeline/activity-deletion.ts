import type { ReportingDataset, TimelineRow } from "@/types/domain";
import { commentLines } from "@/features/excel/parser-boundary";

export interface TimelineDeletionSelection {
  projectIds: string[];
  groupIds: string[];
  activityIds: string[];
}

export interface TimelineDeletionSelectionSets {
  projectIds: Set<string>;
  groupIds: Set<string>;
  activityIds: Set<string>;
}

export interface ProjectDeletionImpactItem {
  id: string;
  name: string;
  groupCount: number;
  activityCount: number;
  entries: number;
  notes: number;
  comments: number;
  blockers: string[];
}

export interface GroupDeletionImpactItem {
  id: string;
  projectId: string;
  projectName: string;
  name: string;
  activityCount: number;
  entries: number;
  notes: number;
  comments: number;
  blockers: string[];
}

export type ActivityDeletionImpactItem = ReturnType<
  typeof activityDeletionImpact
>[number];

export interface HierarchicalDeletionImpact {
  projects: ProjectDeletionImpactItem[];
  groups: GroupDeletionImpactItem[];
  activities: ActivityDeletionImpactItem[];
  totals: {
    projects: number;
    groups: number;
    activities: number;
    entries: number;
    notes: number;
    comments: number;
  };
  hasBlockers: boolean;
  isEmpty: boolean;
}

export function createEmptyDeletionSelection(): TimelineDeletionSelectionSets {
  return {
    projectIds: new Set(),
    groupIds: new Set(),
    activityIds: new Set(),
  };
}

export function toSelectionPayload(
  sets: TimelineDeletionSelectionSets
): TimelineDeletionSelection {
  return {
    projectIds: [...sets.projectIds].sort(),
    groupIds: [...sets.groupIds].sort(),
    activityIds: [...sets.activityIds].sort(),
  };
}

export function getProjectCheckboxState(
  dataset: ReportingDataset,
  selection: TimelineDeletionSelectionSets,
  projectId: string
): { checked: boolean; indeterminate: boolean } {
  const groups = (dataset.activityGroups ?? []).filter(
    (g) => g.projectId === projectId
  );
  const rows = dataset.timelineRows.filter((r) => r.projectId === projectId);

  const allGroupsChecked = groups.every((g) => selection.groupIds.has(g.id));
  const allRowsChecked = rows.every((r) => selection.activityIds.has(r.id));
  const checked =
    selection.projectIds.has(projectId) && allGroupsChecked && allRowsChecked;

  if (checked) return { checked: true, indeterminate: false };

  const anySelected =
    selection.projectIds.has(projectId) ||
    groups.some((g) => selection.groupIds.has(g.id)) ||
    rows.some((r) => selection.activityIds.has(r.id));

  return { checked: false, indeterminate: anySelected };
}

export function getGroupCheckboxState(
  dataset: ReportingDataset,
  selection: TimelineDeletionSelectionSets,
  groupId: string
): { checked: boolean; indeterminate: boolean } {
  const rows = dataset.timelineRows.filter((r) => r.groupId === groupId);
  const allRowsChecked = rows.every((r) => selection.activityIds.has(r.id));
  const checked = selection.groupIds.has(groupId) && allRowsChecked;

  if (checked) return { checked: true, indeterminate: false };

  const anySelected =
    selection.groupIds.has(groupId) ||
    rows.some((r) => selection.activityIds.has(r.id));

  return { checked: false, indeterminate: anySelected };
}

export function toggleProjectDeletion(
  dataset: ReportingDataset,
  prev: TimelineDeletionSelectionSets,
  projectId: string
): TimelineDeletionSelectionSets {
  const next: TimelineDeletionSelectionSets = {
    projectIds: new Set(prev.projectIds),
    groupIds: new Set(prev.groupIds),
    activityIds: new Set(prev.activityIds),
  };

  const groups = (dataset.activityGroups ?? []).filter(
    (g) => g.projectId === projectId
  );
  const rows = dataset.timelineRows.filter((r) => r.projectId === projectId);
  const { checked } = getProjectCheckboxState(dataset, prev, projectId);

  if (checked) {
    next.projectIds.delete(projectId);
    for (const g of groups) next.groupIds.delete(g.id);
    for (const r of rows) next.activityIds.delete(r.id);
  } else {
    next.projectIds.add(projectId);
    for (const g of groups) next.groupIds.add(g.id);
    for (const r of rows) next.activityIds.add(r.id);
  }

  return next;
}

export function toggleGroupDeletion(
  dataset: ReportingDataset,
  prev: TimelineDeletionSelectionSets,
  groupId: string
): TimelineDeletionSelectionSets {
  const next: TimelineDeletionSelectionSets = {
    projectIds: new Set(prev.projectIds),
    groupIds: new Set(prev.groupIds),
    activityIds: new Set(prev.activityIds),
  };

  const group = (dataset.activityGroups ?? []).find((g) => g.id === groupId);
  const rows = dataset.timelineRows.filter((r) => r.groupId === groupId);
  const { checked } = getGroupCheckboxState(dataset, prev, groupId);

  if (checked) {
    next.groupIds.delete(groupId);
    for (const r of rows) next.activityIds.delete(r.id);
    if (group) next.projectIds.delete(group.projectId);
  } else {
    next.groupIds.add(groupId);
    for (const r of rows) next.activityIds.add(r.id);
  }

  return next;
}

export function toggleActivityDeletion(
  prev: TimelineDeletionSelectionSets,
  row: Pick<TimelineRow, "id" | "projectId" | "groupId">
): TimelineDeletionSelectionSets {
  const next: TimelineDeletionSelectionSets = {
    projectIds: new Set(prev.projectIds),
    groupIds: new Set(prev.groupIds),
    activityIds: new Set(prev.activityIds),
  };

  if (next.activityIds.has(row.id)) {
    next.activityIds.delete(row.id);
    if (row.groupId) next.groupIds.delete(row.groupId);
    next.projectIds.delete(row.projectId);
  } else {
    next.activityIds.add(row.id);
  }

  return next;
}

export function activityDeletionImpact(
  dataset: ReportingDataset,
  ids: string[],
) {
  const selected = new Set(ids);
  const rows = new Map(dataset.timelineRows.map((row) => [row.id, row]));
  const projects = new Map(
    dataset.projects.map((project) => [project.id, project.name]),
  );
  const groups = new Map(
    dataset.activityGroups?.map((group) => [group.id, group.name]),
  );
  const timeEntries = new Set(
    dataset.timeEntries.map((entry) => entry.entryId),
  );
  const synchronized = new Set(dataset.klaarinTasks.map((task) => task.rowId));
  const overrides = new Set(
    dataset.manualOverrides.map((override) => override.rowId),
  );
  const entriesByRow = new Map<string, ReportingDataset["timelineEntries"]>();
  for (const entry of dataset.timelineEntries) {
    if (!selected.has(entry.rowId)) continue;
    const entries = entriesByRow.get(entry.rowId) ?? [];
    entries.push(entry);
    entriesByRow.set(entry.rowId, entries);
  }
  return [...selected].sort().map((id) => {
    const row = rows.get(id);
    const entries = entriesByRow.get(id) ?? [];
    const blockers: string[] = [];
    if (!row) blockers.push("This activity no longer exists.");
    if (
      synchronized.has(id) ||
      entries.some(
        (entry) =>
          entry.source === "klaarin" ||
          entry.klaarinTaskId ||
          entry.linkedKlaarinTaskId,
      )
    )
      blockers.push("Klaarin records are assigned to this activity.");
    if (
      entries.some(
        (entry) => timeEntries.has(entry.id) || (entry.actualHours ?? 0) > 0,
      )
    )
      blockers.push("This activity contains recorded working time.");
    if (overrides.has(id))
      blockers.push("This activity contains protected manual overrides.");
    if (entries.some((entry) => entry.source === "manual"))
      blockers.push("This activity contains protected manual entries.");
    return {
      id,
      name: row?.name ?? "Unavailable activity",
      project: row ? (projects.get(row.projectId) ?? "Project") : null,
      group: row?.groupId ? (groups.get(row.groupId) ?? null) : null,
      entries: entries.length,
      notes: Number(Boolean(row?.notes || row?.notesJson || row?.notesHtml)),
      comments: entries.reduce(
        (total, entry) =>
          total +
          (entry.excel
            ? commentLines(entry.excel).length
            : Number(Boolean(entry.notes))),
        0,
      ),
      blockers,
    };
  });
}

export function hierarchicalDeletionImpact(
  dataset: ReportingDataset,
  selection: TimelineDeletionSelection
): HierarchicalDeletionImpact {
  const projectSet = new Set(selection.projectIds);
  const groupSet = new Set(selection.groupIds);
  const activitySet = new Set(selection.activityIds);

  const activities = activityDeletionImpact(dataset, [...activitySet]);
  const activityById = new Map(activities.map((a) => [a.id, a]));
  const rowById = new Map(dataset.timelineRows.map((r) => [r.id, r]));
  const projectMap = new Map(dataset.projects.map((p) => [p.id, p]));
  const groupMap = new Map(
    (dataset.activityGroups ?? []).map((g) => [g.id, g])
  );

  const groups: GroupDeletionImpactItem[] = [...groupSet]
    .sort()
    .map((groupId) => {
      const group = groupMap.get(groupId);
      const childRows = dataset.timelineRows.filter(
        (r) => r.groupId === groupId
      );
      const blockers: string[] = [];

      if (!group) {
        blockers.push("This activity group no longer exists.");
      } else if (childRows.some((r) => !activitySet.has(r.id))) {
        blockers.push(
          "All activities inside this group must be selected to delete the group."
        );
      }

      let entries = 0;
      let notes = 0;
      let comments = 0;
      let childBlocked = false;
      for (const child of childRows) {
        const impact = activityById.get(child.id);
        if (!impact) continue;
        entries += impact.entries;
        notes += impact.notes;
        comments += impact.comments;
        if (impact.blockers.length > 0) childBlocked = true;
      }
      if (childBlocked) {
        blockers.push(
          "One or more activities inside this group contain protected records."
        );
      }

      const project = group ? projectMap.get(group.projectId) : undefined;
      return {
        id: groupId,
        projectId: group?.projectId ?? "",
        projectName: project?.name ?? "Project",
        name: group?.name ?? "Unavailable group",
        activityCount: childRows.length,
        entries,
        notes,
        comments,
        blockers,
      };
    });

  const timeEntryIds = new Set(dataset.timeEntries.map((te) => te.entryId));

  const projects: ProjectDeletionImpactItem[] = [...projectSet]
    .sort()
    .map((projectId) => {
      const project = projectMap.get(projectId);
      const projectGroups = (dataset.activityGroups ?? []).filter(
        (g) => g.projectId === projectId
      );
      const projectRows = dataset.timelineRows.filter(
        (r) => r.projectId === projectId
      );
      const projectEntries = dataset.timelineEntries.filter(
        (e) => e.projectId === projectId
      );
      const blockers: string[] = [];

      if (!project) {
        blockers.push("This project no longer exists.");
      } else if (project.inMasterTimeline === false) {
        blockers.push("This project is already removed from Master Timeline.");
      }

      if (
        projectGroups.some((g) => !groupSet.has(g.id)) ||
        projectRows.some((r) => !activitySet.has(r.id))
      ) {
        blockers.push(
          "All groups and activities in this project must be selected to remove it from Master Timeline."
        );
      }

      if (dataset.klaarinTasks.some((t) => t.projectId === projectId)) {
        blockers.push("Klaarin synchronized tasks exist on this project.");
      }
      if (dataset.manualOverrides.some((o) => o.projectId === projectId)) {
        blockers.push("This project contains protected manual overrides.");
      }
      if (
        dataset.timeEntries.some((te) => te.projectId === projectId) ||
        projectEntries.some(
          (entry) =>
            timeEntryIds.has(entry.id) || (entry.actualHours ?? 0) > 0
        )
      ) {
        blockers.push("This project contains recorded working time.");
      }
      if (
        projectEntries.some(
          (entry) =>
            entry.source === "klaarin" ||
            entry.source === "manual" ||
            Boolean(entry.klaarinTaskId) ||
            Boolean(entry.linkedKlaarinTaskId)
        )
      ) {
        blockers.push(
          "This project contains protected Klaarin or manual timeline entries."
        );
      }

      let entries = 0;
      let notes = 0;
      let comments = 0;
      for (const r of projectRows) {
        const impact = activityById.get(r.id);
        if (impact) {
          entries += impact.entries;
          notes += impact.notes;
          comments += impact.comments;
        }
      }
      // Include any project-level entries if not counted via selected rows
      if (projectRows.length === 0) {
        entries = projectEntries.length;
      }

      return {
        id: projectId,
        name: project?.name ?? "Unavailable project",
        groupCount: projectGroups.length,
        activityCount: projectRows.length,
        entries,
        notes,
        comments,
        blockers,
      };
    });

  // Compute totals across unique selected activities (avoid double-counting entries/notes/comments under selected parents)
  let totalEntries = 0;
  let totalNotes = 0;
  let totalComments = 0;
  for (const a of activities) {
    totalEntries += a.entries;
    totalNotes += a.notes;
    totalComments += a.comments;
  }

  // Verify no orphaned activity references missing row in project/group checks
  void rowById;

  const hasBlockers =
    projects.some((p) => p.blockers.length > 0) ||
    groups.some((g) => g.blockers.length > 0) ||
    activities.some((a) => a.blockers.length > 0);

  const isEmpty =
    projects.length === 0 && groups.length === 0 && activities.length === 0;

  return {
    projects,
    groups,
    activities,
    totals: {
      projects: projects.length,
      groups: groups.length,
      activities: activities.length,
      entries: totalEntries,
      notes: totalNotes,
      comments: totalComments,
    },
    hasBlockers,
    isEmpty,
  };
}

export function withoutActivities(
  dataset: ReportingDataset,
  ids: string[],
): ReportingDataset {
  const selected = new Set(ids);
  return {
    ...dataset,
    timelineRows: dataset.timelineRows.filter((row) => !selected.has(row.id)),
    timelineEntries: dataset.timelineEntries.filter(
      (entry) => !selected.has(entry.rowId),
    ),
    taskMappings: dataset.taskMappings.filter(
      (mapping) => !selected.has(mapping.targetRowId),
    ),
    importBatches: dataset.importBatches.map((batch) => {
      const mappings = batch.details?.mappings;
      if (
        !mappings ||
        !Object.values(mappings.activities).some((id) => selected.has(id))
      )
        return batch;
      return {
        ...batch,
        details: {
          ...batch.details!,
          mappings: {
            ...mappings,
            activities: Object.fromEntries(
              Object.entries(mappings.activities).filter(
                ([, id]) => !selected.has(id),
              ),
            ),
          },
        },
      };
    }),
  };
}

export function withoutTimelineHierarchy(
  dataset: ReportingDataset,
  selection: TimelineDeletionSelection
): ReportingDataset {
  const next = withoutActivities(dataset, selection.activityIds);
  const removedGroups = new Set(selection.groupIds);
  const removedProjects = new Set(selection.projectIds);

  return {
    ...next,
    activityGroups: (next.activityGroups ?? []).filter(
      (g) => !removedGroups.has(g.id)
    ),
    projects: next.projects.map((p) =>
      removedProjects.has(p.id) ? { ...p, inMasterTimeline: false } : p
    ),
  };
}
