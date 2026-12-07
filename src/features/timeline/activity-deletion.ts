import type { ReportingDataset } from "@/types/domain";
import { commentLines } from "@/features/excel/parser-boundary";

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
