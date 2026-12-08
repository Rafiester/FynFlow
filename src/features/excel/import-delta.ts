import type { ReportingDataset } from "@/types/domain";
import { aliasKey, type planImport } from "./import-plan";

function changed<T extends { id: string }>(before: T[], after: T[]) {
  const previous = new Map(before.map((x) => [x.id, x]));
  return after.filter((x) => previous.get(x.id) !== x);
}
export function aliasRecords(aliases: string[]) {
  return aliases.map((label) => ({ label, key: aliasKey(label) }));
}
export function importDelta(
  base: ReportingDataset,
  plan: ReturnType<typeof planImport>,
) {
  const { next, batch } = plan;
  const retained = new Set(next.timelineEntries.map((e) => e.id));
  return {
    projects: changed(base.projects, next.projects).map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      import_order: p.importOrder,
      in_master_timeline: p.inMasterTimeline,
    })),
    aliases: changed(base.projects, next.projects)
      .filter((p) => {
        const oldAliases = base.projects.find((old) => old.id === p.id)?.aliases;
        if (!p.aliases || p.aliases === oldAliases) return false;
        return p.aliases.length > 0 || (oldAliases?.length ?? 0) > 0;
      })
      .map((p) => ({ project_id: p.id, aliases: aliasRecords(p.aliases!) })),
    statuses: changed(base.statuses, next.statuses).map((s) => ({
      id: s.id,
      name: s.name,
      color_hex: s.colorHex,
      sort_order: s.order,
    })),
    groups: changed(base.activityGroups ?? [], next.activityGroups ?? []).map(
      (g) => ({
        id: g.id,
        project_id: g.projectId,
        name: g.name,
        sort_order: g.order,
      }),
    ),
    rows: changed(base.timelineRows, next.timelineRows).map((r) => ({
      id: r.id,
      project_id: r.projectId,
      name: r.name,
      sort_order: r.order,
      source: r.source,
      is_additional_request: r.isAdditionalRequest,
      status_id: r.statusId,
      group_id: r.groupId,
      excel_source: r.excelSource,
      notes: r.notes,
      notes_json: r.notesJson,
      notes_html: r.notesHtml,
      notes_updated_at: r.notesUpdatedAt,
      notes_updated_by: r.notesUpdatedBy,
    })),
    entries: changed(base.timelineEntries, next.timelineEntries).map((e) => ({
      id: e.id,
      project_id: e.projectId,
      row_id: e.rowId,
      title: e.title,
      year: e.year,
      month: e.month,
      week: e.week,
      start_date: e.startDate,
      end_date: e.endDate,
      is_additional_request: e.isAdditionalRequest,
      excel: e.excel,
      import_batch_id: e.importBatchId,
    })),
    scope: plan.scope,
    remove: base.timelineEntries
      .filter((e) => !retained.has(e.id))
      .map((e) => e.id),
    batch: {
      id: batch.id,
      file_name: batch.fileName,
      row_count: batch.rowCount,
      details: batch.details,
    },
  };
}
