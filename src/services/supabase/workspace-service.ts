import { aliasKey, equivalent } from "@/features/excel/import-plan";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emptyWorkspace, WORKSPACE_SCHEMA } from "@/lib/persistence/workspace";
import { DEFAULT_ACTIVITY_STATUSES } from "@/lib/utils/status-colors";
import { canEditMasterData, canEditTimeline } from "@/lib/auth/permissions";
import type {
  ActivityStatusMaster,
  AppSettings,
  AuditLog,
  ImportBatch,
  KlaarinTask,
  ManualOverride,
  Project,
  ProjectIntegration,
  ReportingDataset,
  SyncLog,
  TaskMapping,
  TeamMember,
  TimeEntry,
  TimelineEntry,
  TimelineRow,
  UserProfile,
} from "@/types/domain";

// PostgREST caps individual responses. A partial baseline would make a repeat import unsafe.
export async function readAll(
  supabase: SupabaseClient,
  table: string,
  order = "id",
  secondary?: string,
  columns = "*",
) {
  const pageSize = 1000;
  const page = (start: number) => {
    let query = supabase
      .from(table)
      .select(columns, start === 0 ? { count: "exact" } : {})
      .order(order);
    if (secondary) query = query.order(secondary);
    // This client has no generated database schema. The workspace mapper owns
    // the projection and normalizes these PostgREST values into domain types.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return query.range(start, start + pageSize - 1).overrideTypes<Record<string, any>[], { merge: false }>();
  };
  const first = await page(0);
  if (first.error || !first.data) throw Error("Could not read " + table);
  const total = first.count;
  if (total === null) throw Error("Unable to verify the complete workspace data.");
  while (first.data.length < total) {
    const more = await page(first.data.length);
    if (more.error || !more.data) throw Error("Incomplete read of " + table);
    if (!more.data.length)
      throw Error("Workspace changed during loading. Reload to continue.");
    first.data.push(...more.data);
  }
  if (first.data.length !== total)
    throw Error("Workspace changed while reading.");
  return first;
}

const MANUAL_OVERRIDES_BASE_COLUMNS =
  "id,cell_key,project_id,row_id,year,month,week,overridden_count,reason,manual_comment,comment_json,comment_html,has_comment_override,comment_source_snapshot,is_locked,version,updated_by,updated_at";
let manualOverrideCellColorColumnPresent: boolean | null = null;

async function readManualOverridesTable(supabase: SupabaseClient) {
  try {
    const res = await readAll(
      supabase,
      "manual_overrides",
      "cell_key",
      undefined,
      `${MANUAL_OVERRIDES_BASE_COLUMNS},cell_color`,
    );
    manualOverrideCellColorColumnPresent = true;
    return res;
  } catch (err) {
    const res = await readAll(
      supabase,
      "manual_overrides",
      "cell_key",
      undefined,
      MANUAL_OVERRIDES_BASE_COLUMNS,
    );
    if (err instanceof Error && /cell_color|Could not read manual_overrides/i.test(err.message)) {
      manualOverrideCellColorColumnPresent = false;
    }
    return res;
  }
}

const WORKSPACE_COLUMNS = {
  projects:
    "id,import_order,code,name,department,status,integration_mode,klaarin_project_id,primary_source,sync_start_date,last_updated_at,is_archived,in_master_timeline,description",
  activity_statuses:
    "id,name,color_hex,sort_order,is_archived",
  project_integrations:
    "id,project_id,klaarin_project_id,klaarin_project_name,mode,sync_start_date,last_synced_at,auto_sync,default_activity_row_name,connection_status",
  timeline_rows:
    "id,group_id,excel_source,project_id,name,sort_order,is_additional_request,source,status_id,historical_status,notes,notes_json,notes_html,notes_updated_at,notes_updated_by",
  timeline_entries:
    "id,excel,project_id,row_id,source,klaarin_task_id,linked_klaarin_task_id,title,year,month,week,start_date,end_date,status,is_planned,assignee_id,estimated_hours,actual_hours,is_additional_request,notes,excel_comment_type,import_batch_id,updated_at",
  klaarin_tasks:
    "id,klaarin_task_id,klaarin_project_id,project_id,row_id,title,assignee_id,status,start_date,deadline,estimated_hours,actual_hours,task_url,tags,category,timeline_id,is_additional_request,updated_at",
  task_mappings:
    "id,project_id,rule_type,match_value,target_row_id,target_row_name,enabled",
  team_members:
    "id,name,role,department,daily_capacity_hours,active",
  time_entries:
    "id,klaarin_task_id,entry_id,team_member_id,project_id,date,hours,source",
  manual_overrides: MANUAL_OVERRIDES_BASE_COLUMNS,
  import_batches:
    "id,details,file_name,imported_at,imported_by,row_count,comment_format_support,status",
  sync_logs:
    "id,project_id,project_name,timestamp,trigger,job_name,status,tasks_processed,new_tasks,updated_tasks,unchanged_tasks,overrides_preserved,error_details,message",
  audit_logs:
    "id,timestamp,actor,actor_user_id,action,entity_type,entity_id,cell_key,project_id,summary",
  activity_groups:
    "id,project_id,name,sort_order",
  project_aliases:
    "key,project_id,label",
};

/**
 * Loads the authoritative shared workspace dataset from Supabase PostgreSQL.
 * Never seeds mock/demo data automatically into a production database.
 */
export async function loadSharedWorkspaceDataset(
  supabase: SupabaseClient
): Promise<ReportingDataset> {
  function readTable(table: keyof typeof WORKSPACE_COLUMNS, order?: string) {
    return readAll(supabase, table, order, undefined, WORKSPACE_COLUMNS[table]);
  }
  const [
    settingsRes,
    projectsRes,
    statusesRes,
    integrationsRes,
    rowsRes,
    entriesRes,
    tasksRes,
    mappingsRes,
    membersRes,
    timeEntriesRes,
    overridesRes,
    batchesRes,
    syncLogsRes,
    auditLogsRes, groupsRes, aliasesRes,
  ] = await Promise.all([
    supabase
      .from("workspace_settings")
      .select("last_synced_at, settings, updated_at")
      .eq("id", "default")
      .maybeSingle(),
    readTable("projects"),
    readTable("activity_statuses"),
    readTable("project_integrations"),
    readTable("timeline_rows"),
    readTable("timeline_entries"),
    readTable("klaarin_tasks"),
    readTable("task_mappings"),
    readTable("team_members"),
    readTable("time_entries"),
    readManualOverridesTable(supabase),
    readTable("import_batches"),
    readTable("sync_logs"),
    readTable("audit_logs"),
    readTable("activity_groups"),
    readTable("project_aliases", "key"),
  ]);

  const firstError =
    groupsRes.error ?? aliasesRes.error ?? settingsRes.error ??
    projectsRes.error ??
    statusesRes.error ??
    integrationsRes.error ??
    rowsRes.error ??
    entriesRes.error ??
    tasksRes.error ??
    mappingsRes.error ??
    membersRes.error ??
    timeEntriesRes.error ??
    overridesRes.error ??
    batchesRes.error ??
    syncLogsRes.error ??
    auditLogsRes.error;

  if (firstError) {
    throw new Error(firstError.message);
  }

  const base = emptyWorkspace();

  const statuses: ActivityStatusMaster[] = (statusesRes.data ?? []).map(
    (s) => ({
      id: s.id,
      name: s.name,
      colorHex: s.color_hex,
      order: s.sort_order,
      isArchived: Boolean(s.is_archived),
    })
  );

  statuses.sort((a, b) => a.order - b.order);
  const aliasesByProject = new Map<string, string[]>();
  for (const a of aliasesRes.data ?? []) {
    const list=aliasesByProject.get(a.project_id) ?? [];list.push(a.label);aliasesByProject.set(a.project_id,list);
  }
  const projects: Project[] = (projectsRes.data ?? []).map((p) => ({
    id: p.id,
    aliases: aliasesByProject.get(p.id) ?? [],
    importOrder: p.import_order ?? undefined,
    code: p.code,
    name: p.name,
    department: p.department,
    status: p.status,
    integrationMode: p.integration_mode,
    klaarinProjectId: p.klaarin_project_id,
    primarySource: p.primary_source,
    syncStartDate: p.sync_start_date,
    lastUpdatedAt: p.last_updated_at,
    isArchived: Boolean(p.is_archived),
    inMasterTimeline: p.in_master_timeline ?? true,
    description: p.description ?? undefined,
  }));

  projects.sort((a,b) => (a.importOrder ?? -1) - (b.importOrder ?? -1) || a.name.localeCompare(b.name));

  const integrations: ProjectIntegration[] = (integrationsRes.data ?? []).map(
    (i) => ({
      id: i.id,
      projectId: i.project_id,
      provider: "klaarin",
      klaarinProjectId: i.klaarin_project_id,
      klaarinProjectName: i.klaarin_project_name,
      mode: i.mode,
      syncStartDate: i.sync_start_date,
      lastSyncedAt: i.last_synced_at,
      autoSync: Boolean(i.auto_sync),
      defaultActivityRowName: i.default_activity_row_name,
      connectionStatus: i.connection_status,
    })
  );

  const timelineRows: TimelineRow[] = (rowsRes.data ?? []).map((r) => ({
    id: r.id,
    groupId:r.group_id ?? null, excelSource:r.excel_source ?? undefined,
    projectId: r.project_id,
    name: r.name,
    order: r.sort_order,
    isAdditionalRequest: Boolean(r.is_additional_request),
    source: r.source,
    statusId: r.status_id,
    historicalStatus: r.historical_status,
    notes: r.notes ?? null,
    notesJson: r.notes_json ?? null,
    notesHtml: r.notes_html ?? null,
    notesUpdatedAt: r.notes_updated_at ?? null,
    notesUpdatedBy: r.notes_updated_by ?? null,
  }));

  const timelineEntries: TimelineEntry[] = (entriesRes.data ?? []).map(
    (e) => ({
      id: e.id,
      excel:e.excel ?? undefined,
      projectId: e.project_id,
      rowId: e.row_id,
      source: e.source,
      klaarinTaskId: e.klaarin_task_id,
      linkedKlaarinTaskId: e.linked_klaarin_task_id,
      title: e.title,
      year: e.year,
      month: e.month,
      week: e.week,
      startDate: e.start_date,
      endDate: e.end_date,
      status: e.status,
      isPlanned: Boolean(e.is_planned),
      assigneeId: e.assignee_id,
      estimatedHours:
        e.estimated_hours !== null ? Number(e.estimated_hours) : null,
      actualHours: e.actual_hours !== null ? Number(e.actual_hours) : null,
      isAdditionalRequest: Boolean(e.is_additional_request),
      notes: e.notes ?? undefined,
      excelCommentType: e.excel_comment_type,
      importBatchId: e.import_batch_id,
      updatedAt: e.updated_at,
    })
  );

  const klaarinTasks: KlaarinTask[] = (tasksRes.data ?? []).map((t) => ({
    id: t.id,
    klaarinTaskId: t.klaarin_task_id,
    klaarinProjectId: t.klaarin_project_id,
    projectId: t.project_id,
    rowId: t.row_id,
    title: t.title,
    assigneeId: t.assignee_id,
    status: t.status,
    startDate: t.start_date ?? "",
    deadline: t.deadline ?? "",
    estimatedHours:
      t.estimated_hours !== null ? Number(t.estimated_hours) : null,
    actualHours: t.actual_hours !== null ? Number(t.actual_hours) : null,
    taskUrl: t.task_url ?? "",
    tags: t.tags ?? [],
    category: t.category ?? "",
    timelineId: t.timeline_id,
    isAdditionalRequest: Boolean(t.is_additional_request),
    updatedAt: t.updated_at,
  }));

  const taskMappings: TaskMapping[] = (mappingsRes.data ?? []).map((m) => ({
    id: m.id,
    projectId: m.project_id,
    ruleType: m.rule_type,
    matchValue: m.match_value,
    targetRowId: m.target_row_id,
    targetRowName: m.target_row_name,
    enabled: Boolean(m.enabled),
  }));

  const teamMembers: TeamMember[] = (membersRes.data ?? []).map((tm) => ({
    id: tm.id,
    name: tm.name,
    role: tm.role,
    department: tm.department,
    dailyCapacityHours:
      tm.daily_capacity_hours !== null ? Number(tm.daily_capacity_hours) : null,
    active: Boolean(tm.active),
  }));

  const timeEntries: TimeEntry[] = (timeEntriesRes.data ?? []).map((te) => ({
    id: te.id,
    klaarinTaskId: te.klaarin_task_id,
    entryId: te.entry_id ?? null,
    teamMemberId: te.team_member_id,
    projectId: te.project_id,
    date: te.date,
    hours: Number(te.hours),
    source: te.source,
  }));

  const manualOverrides: ManualOverride[] = (overridesRes.data ?? []).map(
    (o) => ({
      id: o.id ?? o.cell_key,
      cellKey: o.cell_key,
      projectId: o.project_id,
      rowId: o.row_id,
      year: o.year,
      month: o.month,
      week: o.week,
      overriddenCount: o.overridden_count,
      reason: o.reason ?? "",
      manualComment: o.manual_comment ?? "",
      commentJson: o.comment_json ?? null,
      commentHtml: o.comment_html ?? null,
      hasCommentOverride: Boolean(o.has_comment_override),
      commentSourceSnapshot: o.comment_source_snapshot ?? undefined,
      cellColor: o.cell_color ?? null,
      isLocked: Boolean(o.is_locked),
      version: o.version ?? 1,
      updatedBy: o.updated_by ?? "",
      updatedAt: o.updated_at,
    })
  );

  const importBatches: ImportBatch[] = (batchesRes.data ?? []).map((b) => ({
    id: b.id,
    details:b.details ?? undefined,
    fileName: b.file_name,
    importedAt: b.imported_at,
    importedBy: b.imported_by,
    rowCount: b.row_count,
    commentFormatSupport: b.comment_format_support ?? ["note", "threaded"],
    status: b.status,
  }));

  const syncLogs: SyncLog[] = (syncLogsRes.data ?? []).map((l) => ({
    id: l.id,
    projectId: l.project_id,
    projectName: l.project_name,
    timestamp: l.timestamp,
    trigger: l.trigger,
    jobName: l.job_name,
    status: l.status,
    tasksProcessed: l.tasks_processed,
    newTasks: l.new_tasks,
    updatedTasks: l.updated_tasks,
    unchangedTasks: l.unchanged_tasks,
    overridesPreserved: l.overrides_preserved,
    errorDetails: l.error_details,
    message: l.message,
  }));

  const auditLogs: AuditLog[] = (auditLogsRes.data ?? []).map((a) => ({
    id: a.id,
    timestamp: a.timestamp,
    actor: a.actor,
    actorUserId: a.actor_user_id,
    action: a.action,
    entityType: a.entity_type,
    entityId: a.entity_id,
    cellKey: a.cell_key ?? undefined,
    projectId: a.project_id ?? undefined,
    summary: a.summary,
  }));

  importBatches.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  syncLogs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  auditLogs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const loadedSettings =
    (settingsRes.data?.settings as AppSettings) ?? base.settings;
  return {
    version: WORKSPACE_SCHEMA,
    lastSyncedAt: settingsRes.data?.last_synced_at ?? base.lastSyncedAt,
    projects,
    statuses,
    integrations,
    activityGroups: (groupsRes.data ?? []).map((g) => ({
      id: g.id,
      projectId: g.project_id,
      name: g.name,
      order: g.sort_order,
    })),
    timelineRows,
    timelineEntries,
    klaarinTasks,
    taskMappings,
    teamMembers,
    timeEntries,
    manualOverrides,
    syncLogs,
    auditLogs,
    importBatches,
    settings: loadedSettings,
    workspaceUpdatedAt: settingsRes.data?.updated_at ?? undefined,
  };
}

export async function sharedRevision(db: SupabaseClient): Promise<string> {
  const { data, error } = await db.rpc("workspace_records_revision");
  if (error || typeof data !== "string")
    throw Error("Cannot verify workspace revision. Check database migrations.");
  return data;
}

export async function saveSharedWorkspaceDataset(
  db: SupabaseClient,
  current: ReportingDataset,
  next: ReportingDataset,
  expected: string,
  user: UserProfile
) {
  if (!canEditTimeline(user.role)) throw Error("An editor is required.");
  const original = migrationRows(current);
  const updated = migrationRows(next);
  const changes: Record<string, Record<string, unknown>[]> = {};
  const tables = [
    "timeline_rows",
    "timeline_entries",
    "manual_overrides",
    "audit_logs",
    "sync_logs",
  ];
  if (canEditMasterData(user.role))
    tables.push(
      "workspace_settings",
      "projects",
      "activity_statuses",
      "project_integrations",
      "task_mappings"
    );
  for (const table of tables) {
    const pk = table === "manual_overrides" ? "cell_key" : "id";
    const previous = new Map(original[table]!.map((r) => [r[pk], r]));
    changes[table] = updated[table]!.filter(
      (r) => !equivalent(previous.get(r[pk]), r)
    );
  }
  const overrides = new Set(next.manualOverrides.map((o) => o.cellKey));
  const removed = current.manualOverrides
    .filter((o) => !overrides.has(o.cellKey))
    .map((o) => o.cellKey);
  const { data, error } = await db.rpc("save_workspace_edits", {
    expected,
    changes,
    removed_overrides: removed,
  });
  if (error || typeof data !== "string") {
    const missingCellColor = error?.code === "42703" || /cell_color/i.test(error?.message ?? "");
    throw Error(
      error?.code === "40001"
        ? "Workspace changed. Reload before editing."
        : missingCellColor
          ? "Cell color storage requires applying migration 20261211023000_manual_override_cell_color.sql to Supabase."
          : "Workspace save failed. Changes rolled back."
    );
  }
  return data;
}

// Map only persisted domain fields; private integration credentials live in separate tables.
export function migrationRows(dataset: ReportingDataset) {
  const tables: Record<string, Record<string, unknown>[]> = {};
  tables.activity_statuses = (
    dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES
  ).map((s) => ({
    id: s.id,
    name: s.name,
    color_hex: s.colorHex,
    sort_order: s.order,
    is_archived: Boolean(s.isArchived),
  }));

  tables.projects = dataset.projects.map((p) => ({
    id: p.id,
    import_order: p.importOrder ?? null,
    code: p.code,
    name: p.name,
    department: p.department,
    status: p.status,
    integration_mode: p.integrationMode,
    klaarin_project_id: p.klaarinProjectId,
    primary_source: p.primarySource,
    sync_start_date: p.syncStartDate,
    last_updated_at: p.lastUpdatedAt,
    is_archived: Boolean(p.isArchived),
    in_master_timeline: p.inMasterTimeline !== false,
    description: p.description ?? null,
  }));

  tables.team_members = dataset.teamMembers.map((tm) => ({
    id: tm.id,
    name: tm.name,
    role: tm.role,
    department: tm.department,
    daily_capacity_hours: tm.dailyCapacityHours,
    active: tm.active,
  }));

  tables.project_integrations = dataset.integrations.map((i) => ({
    id: i.id,
    project_id: i.projectId,
    provider: i.provider,
    klaarin_project_id: i.klaarinProjectId,
    klaarin_project_name: i.klaarinProjectName,
    mode: i.mode,
    sync_start_date: i.syncStartDate,
    last_synced_at: i.lastSyncedAt,
    auto_sync: i.autoSync,
    default_activity_row_name: i.defaultActivityRowName,
    connection_status: i.connectionStatus,
  }));

  tables.activity_groups = (dataset.activityGroups ?? []).map((g) => ({
    id: g.id,
    project_id: g.projectId,
    name: g.name,
    sort_order: g.order,
  }));
  tables.project_aliases = dataset.projects.flatMap((p) =>
    (p.aliases ?? []).map((label) => ({
      key: aliasKey(label),
      label,
      project_id: p.id,
    }))
  );

  tables.timeline_rows = dataset.timelineRows.map((r) => ({
    id: r.id,
    group_id: r.groupId ?? null,
    excel_source: r.excelSource ?? null,
    project_id: r.projectId,
    name: r.name,
    sort_order: r.order,
    is_additional_request: r.isAdditionalRequest,
    source: r.source,
    status_id: r.statusId ?? null,
    historical_status: r.historicalStatus ?? null,
    notes: r.notes ?? null,
    notes_json: r.notesJson ?? null,
    notes_html: r.notesHtml ?? null,
    notes_updated_at: r.notesUpdatedAt ?? null,
    notes_updated_by: r.notesUpdatedBy ?? null,
  }));

  tables.timeline_entries = dataset.timelineEntries.map((e) => ({
    id: e.id,
    excel: e.excel ?? null,
    updated_at: e.updatedAt,
    project_id: e.projectId,
    row_id: e.rowId,
    source: e.source,
    klaarin_task_id: e.klaarinTaskId,
    linked_klaarin_task_id: e.linkedKlaarinTaskId,
    title: e.title,
    year: e.year,
    month: e.month,
    week: e.week,
    start_date: e.startDate,
    end_date: e.endDate,
    status: e.status,
    is_planned: e.isPlanned,
    assignee_id: e.assigneeId,
    estimated_hours: e.estimatedHours,
    actual_hours: e.actualHours,
    is_additional_request: e.isAdditionalRequest,
    notes: e.notes ?? null,
    excel_comment_type: e.excelCommentType ?? null,
    import_batch_id: e.importBatchId ?? null,
  }));

  tables.klaarin_tasks = dataset.klaarinTasks.map((t) => ({
    id: t.id,
    klaarin_task_id: t.klaarinTaskId,
    updated_at: t.updatedAt,
    klaarin_project_id: t.klaarinProjectId,
    project_id: t.projectId,
    row_id: t.rowId,
    title: t.title,
    assignee_id: t.assigneeId,
    status: t.status,
    start_date: t.startDate,
    deadline: t.deadline,
    estimated_hours: t.estimatedHours,
    actual_hours: t.actualHours,
    task_url: t.taskUrl,
    tags: t.tags,
    category: t.category,
    timeline_id: t.timelineId,
    is_additional_request: t.isAdditionalRequest,
  }));

  tables.task_mappings = dataset.taskMappings.map((m) => ({
    id: m.id,
    project_id: m.projectId,
    rule_type: m.ruleType,
    match_value: m.matchValue,
    target_row_id: m.targetRowId,
    target_row_name: m.targetRowName,
    enabled: m.enabled,
  }));

  tables.time_entries = dataset.timeEntries.map((te) => ({
    id: te.id,
    klaarin_task_id: te.klaarinTaskId,
    entry_id: te.entryId,
    team_member_id: te.teamMemberId,
    project_id: te.projectId,
    date: te.date,
    hours: te.hours,
    source: te.source,
  }));

  tables.manual_overrides = dataset.manualOverrides.map((o) => ({
    id: o.id,
    cell_key: o.cellKey,
    project_id: o.projectId,
    row_id: o.rowId,
    year: o.year,
    month: o.month,
    week: o.week,
    overridden_count: o.overriddenCount,
    reason: o.reason,
    manual_comment: o.manualComment,
    comment_json: o.commentJson ?? null,
    comment_html: o.commentHtml ?? null,
    has_comment_override: Boolean(o.hasCommentOverride),
    comment_source_snapshot: o.commentSourceSnapshot ?? null,
    ...(manualOverrideCellColorColumnPresent === true ||
    (o.cellColor !== undefined && o.cellColor !== null)
      ? { cell_color: o.cellColor ?? null }
      : {}),
    is_locked: o.isLocked,
    version: o.version ?? 1,
    updated_by: o.updatedBy,
    updated_at: o.updatedAt,
  }));

  tables.import_batches = dataset.importBatches.map((b) => ({
    id: b.id,
    details: b.details ?? null,
    file_name: b.fileName,
    imported_at: b.importedAt,
    imported_by: b.importedBy,
    row_count: b.rowCount,
    comment_format_support: b.commentFormatSupport,
    status: b.status,
  }));

  tables.workspace_settings = [
    {
      id: "default",
      settings: dataset.settings,
      last_synced_at: dataset.lastSyncedAt,
    },
  ];
  tables.sync_logs = dataset.syncLogs.map((l) => ({
    id: l.id,
    project_id: l.projectId,
    project_name: l.projectName,
    timestamp: l.timestamp,
    trigger: l.trigger,
    job_name: l.jobName,
    status: l.status,
    tasks_processed: l.tasksProcessed,
    new_tasks: l.newTasks,
    updated_tasks: l.updatedTasks,
    unchanged_tasks: l.unchangedTasks,
    overrides_preserved: l.overridesPreserved,
    error_details: l.errorDetails ?? null,
    message: l.message,
  }));
  tables.audit_logs = dataset.auditLogs.map((a) => ({
    id: a.id,
    timestamp: a.timestamp,
    actor: a.actor,
    actor_user_id: a.actorUserId ?? null,
    action: a.action,
    entity_type: a.entityType,
    entity_id: a.entityId,
    cell_key: a.cellKey ?? null,
    project_id: a.projectId ?? null,
    summary: a.summary,
  }));
  return tables;
}

export async function migrateLocalDatasetToSupabase(params: {
  admin: SupabaseClient;
  dataset: ReportingDataset;
  user: UserProfile;
}) {
  const { data, error } = await params.admin.rpc("migrate_workspace_snapshot", {
    actor: params.user.id,
    records: migrationRows(params.dataset),
  });
  if (error)
    throw Error(
      "Migration rolled back. Check destination conflicts, schema and user references."
    );
  return { insertedCounts: data as Record<string, number> };
}
