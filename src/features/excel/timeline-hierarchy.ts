import type { ActivityGroup, Project, TimelineRow } from "@/types/domain";

/** Retain the slots of unrelated projects while ordering matched projects as in the workbook. */
export function orderProjects(projects: Project[], ids: string[]) {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const ordered = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
  const selected = new Set(ids);
  let i = 0;
  return projects.map((p) => (selected.has(p.id) ? ordered[i++]! : p));
}

export function activityHierarchy(
  rows: TimelineRow[],
  groups: ActivityGroup[],
  includeEmpty = true,
) {
  const byGroup = new Map<string, TimelineRow[]>();
  for (const row of rows) {
    if (!row.groupId) continue;
    const members = byGroup.get(row.groupId) ?? [];
    members.push(row);
    byGroup.set(row.groupId, members);
  }
  const byId = new Map(groups.map((g) => [g.id, g]));
  const emitted = new Set<string>();
  const blocks: { group?: ActivityGroup; rows: TimelineRow[] }[] = [];
  for (const row of rows) {
    const group = row.groupId ? byId.get(row.groupId) : undefined;
    if (!group) blocks.push({ rows: [row] });
    else if (!emitted.has(group.id)) {
      emitted.add(group.id);
      blocks.push({ group, rows: byGroup.get(group.id)! });
    }
  }
  if (includeEmpty)
    for (const group of groups
      .filter((g) => !emitted.has(g.id))
      .sort((a, b) => a.order - b.order)) {
      const i = blocks.findIndex(
        (b) =>
          (b.group?.order ?? b.rows[0]?.excelSource?.row ?? Infinity) >
          group.order,
      );
      blocks.splice(i === -1 ? blocks.length : i, 0, { group, rows: [] });
    }
  return blocks;
}
