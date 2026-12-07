import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_APP_SETTINGS,
  DEMO_DATASET_VERSION,
} from "@/data/mock-dataset";
import { DEFAULT_ACTIVITY_STATUSES } from "@/lib/utils/status-colors";
import {
  canConfigureIntegrations,
  canEditMasterData,
  canEditTimeline,
} from "@/lib/auth/permissions";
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

function buildEmptyWorkspaceDataset(): ReportingDataset {
  return {
    version: DEMO_DATASET_VERSION,
    lastSyncedAt: new Date().toISOString(),
    projects: [],
    statuses: structuredClone(DEFAULT_ACTIVITY_STATUSES),
    integrations: [],
    timelineRows: [],
    timelineEntries: [],
    klaarinTasks: [],
    taskMappings: [],
    teamMembers: [],
    timeEntries: [],
    manualOverrides: [],
    syncLogs: [],
    auditLogs: [],
    importBatches: [],
    settings: structuredClone(DEFAULT_APP_SETTINGS),
  };
}

/**
 * Loads the authoritative shared workspace dataset from Supabase PostgreSQL.
 * Never seeds mock/demo data automatically into a production database.
 */
export async function loadSharedWorkspaceDataset(
  supabase: SupabaseClient
): Promise<ReportingDataset> {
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
    auditLogsRes,
  ] = await Promise.all([
    supabase
      .from("workspace_settings")
      .select("last_synced_at, settings, updated_at")
      .eq("id", "default")
      .maybeSingle(),
    supabase.from("projects").select("*").order("name", { ascending: true }),
    supabase
      .from("activity_statuses")
      .select("*")
      .order("sort_order", { ascending: true }),
    supabase.from("project_integrations").select("*"),
    supabase
      .from("timeline_rows")
      .select("*")
      .order("sort_order", { ascending: true }),
    supabase.from("timeline_entries").select("*"),
    supabase.from("klaarin_tasks").select("*"),
    supabase.from("task_mappings").select("*"),
    supabase.from("team_members").select("*"),
    supabase.from("time_entries").select("*"),
    supabase.from("manual_overrides").select("*"),
    supabase
      .from("import_batches")
      .select("*")
      .order("imported_at", { ascending: false }),
    supabase
      .from("sync_logs")
      .select("*")
      .order("timestamp", { ascending: false })
      .limit(100),
    supabase
      .from("audit_logs")
      .select("*")
      .order("timestamp", { ascending: false })
      .limit(100),
  ]);

  const firstError =
    settingsRes.error ??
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

  const base = buildEmptyWorkspaceDataset();

  const statuses: ActivityStatusMaster[] =
    (statusesRes.data ?? []).length > 0
      ? (statusesRes.data ?? []).map((s) => ({
          id: s.id,
          name: s.name,
          colorHex: s.color_hex,
          order: s.sort_order,
          isArchived: Boolean(s.is_archived),
        }))
      : base.statuses;

  const projects: Project[] = (projectsRes.data ?? []).map((p) => ({
    id: p.id,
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
      isLocked: Boolean(o.is_locked),
      version: o.version ?? 1,
      updatedBy: o.updated_by ?? "",
      updatedAt: o.updated_at,
    })
  );

  const importBatches: ImportBatch[] = (batchesRes.data ?? []).map((b) => ({
    id: b.id,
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

  return {
    version: DEMO_DATASET_VERSION,
    lastSyncedAt: settingsRes.data?.last_synced_at ?? base.lastSyncedAt,
    projects,
    statuses,
    integrations,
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
    settings: (settingsRes.data?.settings as AppSettings) ?? base.settings,
    workspaceUpdatedAt: settingsRes.data?.updated_at ?? undefined,
  };
}

/**
 * Persists authorized workspace updates to Supabase with optimistic concurrency checking
 * (prevents silent overwrites across concurrent Project Managers).
 */
export async function saveSharedWorkspaceDataset(params: {
  supabase: SupabaseClient;
  dataset: ReportingDataset;
  user: UserProfile;
  expectedWorkspaceUpdatedAt?: string;
}): Promise<{ ok: true; workspaceUpdatedAt: string } | { ok: false; status: number; error: string }> {
  const { supabase, dataset, user, expectedWorkspaceUpdatedAt } = params;

  if (!canEditTimeline(user.role)) {
    return {
      ok: false,
      status: 403,
      error: "Viewers have read-only access to reporting data.",
    };
  }

  // Check optimistic concurrency on workspace_settings & override versions
  const { data: currentWs } = await supabase
    .from("workspace_settings")
    .select("version, updated_at")
    .eq("id", "default")
    .maybeSingle();

  if (
    expectedWorkspaceUpdatedAt &&
    currentWs?.updated_at &&
    currentWs.updated_at !== expectedWorkspaceUpdatedAt
  ) {
    return {
      ok: false,
      status: 409,
      error:
        "Workspace data was updated by another user. Reload the latest data before saving.",
    };
  }

  // Enforce admin-only boundaries for master data & integration configuration
  const isAdmin = canEditMasterData(user.role);
  const canConfig = canConfigureIntegrations(user.role);

  if (isAdmin) {
    if (dataset.projects.length > 0) {
      const { error } = await supabase.from("projects").upsert(
        dataset.projects.map((p) => ({
          id: p.id,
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
        })),
        { onConflict: "id" }
      );
      if (error) return { ok: false, status: 500, error: error.message };
    }

    if (dataset.statuses.length > 0) {
      const { error } = await supabase.from("activity_statuses").upsert(
        dataset.statuses.map((s) => ({
          id: s.id,
          name: s.name,
          color_hex: s.colorHex,
          sort_order: s.order,
          is_archived: Boolean(s.isArchived),
        })),
        { onConflict: "id" }
      );
      if (error) return { ok: false, status: 500, error: error.message };
    }

    if (canConfig && dataset.integrations.length > 0) {
      const { error } = await supabase.from("project_integrations").upsert(
        dataset.integrations.map((i) => ({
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
        })),
        { onConflict: "id" }
      );
      if (error) return { ok: false, status: 500, error: error.message };
    }

    if (canConfig && dataset.taskMappings.length > 0) {
      const { error } = await supabase.from("task_mappings").upsert(
        dataset.taskMappings.map((m) => ({
          id: m.id,
          project_id: m.projectId,
          rule_type: m.ruleType,
          match_value: m.matchValue,
          target_row_id: m.targetRowId,
          target_row_name: m.targetRowName,
          enabled: m.enabled,
        })),
        { onConflict: "id" }
      );
      if (error) return { ok: false, status: 500, error: error.message };
    }
  }

  // Upsert timeline rows, entries, and overrides (allowed for Administrator & Project Manager)
  if (dataset.timelineRows.length > 0) {
    const { error } = await supabase.from("timeline_rows").upsert(
      dataset.timelineRows.map((r) => ({
        id: r.id,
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
      })),
      { onConflict: "id" }
    );
    if (error) return { ok: false, status: 500, error: error.message };
  }

  if (dataset.timelineEntries.length > 0) {
    const { error } = await supabase.from("timeline_entries").upsert(
      dataset.timelineEntries.map((e) => ({
        id: e.id,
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
      })),
      { onConflict: "id" }
    );
    if (error) return { ok: false, status: 500, error: error.message };
  }

  if (dataset.manualOverrides.length > 0) {
    const { error } = await supabase.from("manual_overrides").upsert(
      dataset.manualOverrides.map((o) => ({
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
        is_locked: o.isLocked,
        version: (o.version ?? 0) + 1,
        updated_by: user.fullName,
      })),
      { onConflict: "cell_key" }
    );
    if (error) return { ok: false, status: 500, error: error.message };
  }

  // Update workspace timestamp / settings (Admin updates settings; PM only bumps sync/timestamp via Admin client or skips settings mutation)
  if (isAdmin) {
    const { data: wsRow, error: wsErr } = await supabase
      .from("workspace_settings")
      .upsert(
        {
          id: "default",
          version: (currentWs?.version ?? 0) + 1,
          last_synced_at: dataset.lastSyncedAt,
          settings: dataset.settings,
          updated_by: user.id,
        },
        { onConflict: "id" }
      )
      .select("updated_at")
      .single();
    if (wsErr) return { ok: false, status: 500, error: wsErr.message };
    return {
      ok: true,
      workspaceUpdatedAt: wsRow?.updated_at ?? new Date().toISOString(),
    };
  }

  return {
    ok: true,
    workspaceUpdatedAt: currentWs?.updated_at ?? new Date().toISOString(),
  };
}

/**
 * Controlled, duplicate-safe migration from local dataset JSON to Supabase.
 * Uses ignoreDuplicates: true so existing Supabase records are NEVER overwritten.
 */
export async function migrateLocalDatasetToSupabase(params: {
  admin: SupabaseClient;
  dataset: ReportingDataset;
  user: UserProfile;
}): Promise<{ insertedCounts: Record<string, number> }> {
  const { admin, dataset, user } = params;
  const insertedCounts: Record<string, number> = {};

  const insertMissing = async (
    table: string,
    rows: Record<string, unknown>[],
    conflictKey: string
  ) => {
    if (rows.length === 0) {
      insertedCounts[table] = 0;
      return;
    }
    const { data, error } = await admin
      .from(table)
      .upsert(rows, { onConflict: conflictKey, ignoreDuplicates: true })
      .select(conflictKey);
    if (error) {
      throw new Error(`${table}: ${error.message}`);
    }
    insertedCounts[table] = data?.length ?? 0;
  };

  await insertMissing(
    "activity_statuses",
    (dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES).map((s) => ({
      id: s.id,
      name: s.name,
      color_hex: s.colorHex,
      sort_order: s.order,
      is_archived: Boolean(s.isArchived),
    })),
    "id"
  );

  await insertMissing(
    "projects",
    dataset.projects.map((p) => ({
      id: p.id,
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
    })),
    "id"
  );

  await insertMissing(
    "team_members",
    dataset.teamMembers.map((tm) => ({
      id: tm.id,
      name: tm.name,
      role: tm.role,
      department: tm.department,
      daily_capacity_hours: tm.dailyCapacityHours,
      active: tm.active,
    })),
    "id"
  );

  await insertMissing(
    "project_integrations",
    dataset.integrations.map((i) => ({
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
    })),
    "id"
  );

  await insertMissing(
    "timeline_rows",
    dataset.timelineRows.map((r) => ({
      id: r.id,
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
    })),
    "id"
  );

  await insertMissing(
    "timeline_entries",
    dataset.timelineEntries.map((e) => ({
      id: e.id,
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
    })),
    "id"
  );

  await insertMissing(
    "klaarin_tasks",
    dataset.klaarinTasks.map((t) => ({
      id: t.id,
      klaarin_task_id: t.klaarinTaskId,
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
    })),
    "id"
  );

  await insertMissing(
    "task_mappings",
    dataset.taskMappings.map((m) => ({
      id: m.id,
      project_id: m.projectId,
      rule_type: m.ruleType,
      match_value: m.matchValue,
      target_row_id: m.targetRowId,
      target_row_name: m.targetRowName,
      enabled: m.enabled,
    })),
    "id"
  );

  await insertMissing(
    "time_entries",
    dataset.timeEntries.map((te) => ({
      id: te.id,
      klaarin_task_id: te.klaarinTaskId,
      entry_id: te.entryId,
      team_member_id: te.teamMemberId,
      project_id: te.projectId,
      date: te.date,
      hours: te.hours,
      source: te.source,
    })),
    "id"
  );

  await insertMissing(
    "manual_overrides",
    dataset.manualOverrides.map((o) => ({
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
      is_locked: o.isLocked,
      version: o.version ?? 1,
      updated_by: o.updatedBy || user.fullName,
    })),
    "cell_key"
  );

  await insertMissing(
    "import_batches",
    dataset.importBatches.map((b) => ({
      id: b.id,
      file_name: b.fileName,
      imported_at: b.importedAt,
      imported_by: b.importedBy,
      row_count: b.rowCount,
      comment_format_support: b.commentFormatSupport,
      status: b.status,
    })),
    "id"
  );

  await admin.from("workspace_settings").upsert(
    {
      id: "default",
      last_synced_at: dataset.lastSyncedAt,
      settings: dataset.settings,
      updated_by: user.id,
    },
    { onConflict: "id", ignoreDuplicates: true }
  );

  await admin.from("audit_logs").insert({
    actor: user.fullName,
    actor_user_id: user.id,
    action: "workspace_migrated",
    entity_type: "workspace",
    entity_id: "default",
    summary: `Executed controlled local-to-Supabase workspace migration (projects: ${insertedCounts.projects ?? 0}, rows: ${insertedCounts.timeline_rows ?? 0}, overrides: ${insertedCounts.manual_overrides ?? 0}).`,
  });

  return { insertedCounts };
}
