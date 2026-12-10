import { createSupabaseAdminClient } from "@/lib/supabase/server";
import type { KlaarinErrorCode } from "@/features/klaarin/connection-model";
import type {
  KlaarinCalendarHolidayRow, KlaarinTeamMemberRow, KlaarinTeamRecord,
  KlaarinWorkloadOverview, KlaarinWorkloadSyncRun,
} from "@/features/klaarin/workload-model";
import {
  aggregatePeriodTimeEntries, extractSyncedTaskHours, getCurrentJakartaMonthBounds,
  resolveDescendantTeamIds, toJakartaUtcRange,
} from "@/lib/calculations/klaarin-workload";
import { getKlaarinConfiguration, resolveKlaarinAccess, savedKlaarinConnection, withKlaarinAccess } from "./connection";
import {
  readKlaarinPersistedHolidays, readKlaarinTeams, readKlaarinTimeReportEntries,
  readKlaarinWorkloadSnapshot,
} from "./mcp";
import { KlaarinFailure } from "./oauth";
import { classifyPostgrestStorageError } from "./storage-diagnostics";

const teamsTable = "klaarin_teams";
const membersTable = "klaarin_team_members";
const membershipsTable = "klaarin_team_memberships";
const entriesTable = "klaarin_time_entries";
const snapshotsTable = "klaarin_workload_snapshots";
const holidaysTable = "klaarin_calendar_holidays";
const runsTable = "klaarin_workload_sync_runs";
const taskDirectoryTable = "klaarin_task_directory";
const taskLinksTable = "klaarin_task_project_links";

const runFields =
  "id,sync_kind,team_ids,period_from,period_to,started_at,finished_at,lease_until,status,stage,pages,retrieved,processed,details,error";

function normalizePgError(error: { code?: string; message?: string } | null, table = "klaarin_workload_sync_runs"): never {
  if (error?.code === "23505") throw new KlaarinFailure("workload_busy");
  throw new KlaarinFailure(classifyPostgrestStorageError(error, "workload", table).code);
}

function getSelectedAndResolvedTeamIds(teams: KlaarinTeamRecord[]): { selectedTeamIds: number[]; resolvedTeamIds: number[] } {
  const selectedTeamIds = teams.filter((team) => team.is_selected).map((team) => team.external_team_id);
  const resolvedTeamIds = selectedTeamIds.length > 0
    ? resolveDescendantTeamIds(teams, selectedTeamIds)
    : teams.map((team) => team.external_team_id);
  return { selectedTeamIds, resolvedTeamIds };
}

export async function readKlaarinWorkloadOverview(filters: {
  periodFrom?: string;
  periodTo?: string;
} = {}): Promise<KlaarinWorkloadOverview> {
  const { workspaceId } = getKlaarinConfiguration();

  const defaults = getCurrentJakartaMonthBounds();
  const periodFrom = filters.periodFrom ?? defaults.periodFrom;
  const periodTo = filters.periodTo ?? defaults.periodTo;
  const { startIso, endIso } = toJakartaUtcRange(periodFrom, periodTo);
  const targetYear = Number(periodFrom.slice(0, 4));
  const targetMonth = Number(periodFrom.slice(5, 7));

  const db = createSupabaseAdminClient();
  const [teamsRes, membersRes, membershipsRes, entriesRes, snapshotsRes, holidaysRes, tasksRes, runsRes] =
    await Promise.all([
      db.from(teamsTable)
        .select("workspace_id,external_team_id,name,parent_team_id,is_selected,external_created_at,external_updated_at,last_synced_at")
        .eq("workspace_id", workspaceId)
        .order("name"),
      db.from(membersTable)
        .select("external_user_id,display_name,workspace_role,is_active,last_synced_at")
        .eq("workspace_id", workspaceId)
        .order("display_name", { nullsFirst: false }),
      db.from(membershipsTable)
        .select("external_team_id,external_user_id,team_role,joined_at")
        .eq("workspace_id", workspaceId),
      db.from(entriesTable)
        .select("external_entry_id,external_user_id,external_task_id,external_project_id,start_at,end_at,duration_seconds,is_running,task_is_archived")
        .eq("workspace_id", workspaceId)
        .is("removed_at", null)
        .lte("start_at", endIso)
        .or(`end_at.gte.${startIso},end_at.is.null`),
      db.from(snapshotsTable)
        .select("external_user_id,display_name,workspace_role,task_count,total_capacity_hours,utilization_percentage,unavailable_reason,working_hours_per_day,working_days_per_month,total_monthly_hours,time_data_available,retrieved_at")
        .eq("workspace_id", workspaceId)
        .eq("period_from", periodFrom)
        .eq("period_to", periodTo)
        .order("retrieved_at", { ascending: false }),
      db.from(holidaysTable)
        .select("holiday_date,name,external_holiday_id,last_synced_at")
        .eq("workspace_id", workspaceId)
        .gte("holiday_date", periodFrom)
        .lte("holiday_date", periodTo)
        .order("holiday_date"),
      db.from(taskDirectoryTable)
        .select("external_task_id,payload")
        .eq("workspace_id", workspaceId)
        .not("payload", "is", null),
      db.from(runsTable)
        .select(runFields)
        .eq("workspace_id", workspaceId)
        .order("started_at", { ascending: false })
        .limit(20),
    ]);

  const teamOvCheck = [
    ["klaarin_teams", teamsRes],
    ["klaarin_team_members", membersRes],
    ["klaarin_team_memberships", membershipsRes],
    ["klaarin_time_entries", entriesRes],
    ["klaarin_workload_snapshots", snapshotsRes],
    ["klaarin_calendar_holidays", holidaysRes],
    ["klaarin_task_directory", tasksRes],
    ["klaarin_workload_sync_runs", runsRes],
  ] as const;
  const firstOvErr = teamOvCheck.find(([, res]) => Boolean(res.error));
  if (firstOvErr) {
    throw new KlaarinFailure(classifyPostgrestStorageError(firstOvErr[1].error, "workload", firstOvErr[0]).code);
  }

  const teams = (teamsRes.data ?? []) as KlaarinTeamRecord[];
  const { selectedTeamIds, resolvedTeamIds } = getSelectedAndResolvedTeamIds(teams);
  const resolvedTeamSet = new Set(resolvedTeamIds);
  const teamNamesById = new Map(teams.map((t) => [t.external_team_id, t.name]));

  const memberTeamsMap = new Map<string, Set<number>>();
  for (const membership of membershipsRes.data ?? []) {
    if (selectedTeamIds.length > 0 && !resolvedTeamSet.has(membership.external_team_id)) continue;
    const set = memberTeamsMap.get(membership.external_user_id) ?? new Set<number>();
    set.add(membership.external_team_id);
    memberTeamsMap.set(membership.external_user_id, set);
  }

  const snapshotByUser = new Map<string, NonNullable<typeof snapshotsRes.data>[number]>();
  for (const snap of snapshotsRes.data ?? []) {
    if (!snapshotByUser.has(snap.external_user_id)) snapshotByUser.set(snap.external_user_id, snap);
  }

  const firstSnapshot = snapshotsRes.data?.[0];
  const workingHoursPerDay = firstSnapshot ? Number(firstSnapshot.working_hours_per_day) : 0;

  // Group synced tasks per assignee for estimate + task count cross-reference.
  const tasksByUser = new Map<string, { taskCount: number; estimatedHours: number; hasAnyEstimate: boolean; unestimatedCount: number }>();
  for (const row of tasksRes.data ?? []) {
    const payload = row.payload as Record<string, unknown> | null;
    if (!payload) continue;
    const assignee = payload.assignee as { id?: unknown } | null | undefined;
    const userId = typeof assignee?.id === "string" ? assignee.id : null;
    if (!userId) continue;

    const current = tasksByUser.get(userId) ?? { taskCount: 0, estimatedHours: 0, hasAnyEstimate: false, unestimatedCount: 0 };
    current.taskCount += 1;
    const hours = extractSyncedTaskHours(payload, workingHoursPerDay);
    if (hours !== null) {
      current.estimatedHours += hours;
      current.hasAnyEstimate = true;
    } else {
      current.unestimatedCount += 1;
    }
    tasksByUser.set(userId, current);
  }

  const entriesByUser = new Map<string, { startAt: string; endAt: string | null; durationSeconds: number | null; isRunning: boolean }[]>();
  for (const entry of entriesRes.data ?? []) {
    const list = entriesByUser.get(entry.external_user_id) ?? [];
    list.push({
      startAt: entry.start_at,
      endAt: entry.end_at,
      durationSeconds: entry.duration_seconds,
      isRunning: entry.is_running,
    });
    entriesByUser.set(entry.external_user_id, list);
  }

  const visibleMemberRows = (membersRes.data ?? []).filter((member) =>
    selectedTeamIds.length === 0 || memberTeamsMap.has(member.external_user_id),
  );

  const members: KlaarinTeamMemberRow[] = visibleMemberRows.map((member) => {
    const userId = member.external_user_id;
    const userTeamIds = [...(memberTeamsMap.get(userId) ?? [])].sort((a, b) => a - b);
    const snap = snapshotByUser.get(userId);
    const taskStats = tasksByUser.get(userId);
    const userEntries = entriesByUser.get(userId) ?? [];
    const timeAgg = aggregatePeriodTimeEntries(userEntries, targetYear, targetMonth, periodFrom, periodTo);

    const unavailableReason = (snap?.unavailable_reason as "leave" | "holiday" | null | undefined) ?? null;
    const availabilityStatus: KlaarinTeamMemberRow["availability_status"] = unavailableReason
      ? unavailableReason
      : timeAgg.totalFinalizedSeconds !== null || snap?.time_data_available
        ? "time_data"
        : snap
          ? "estimate_fallback"
          : "no_data";

    return {
      external_user_id: userId,
      display_name: member.display_name ?? snap?.display_name ?? null,
      workspace_role: member.workspace_role ?? snap?.workspace_role ?? null,
      is_active: member.is_active,
      team_ids: userTeamIds,
      team_names: userTeamIds.map((id) => teamNamesById.get(id) ?? `Team #${id}`),
      task_count: snap?.task_count ?? taskStats?.taskCount ?? 0,
      estimated_hours: taskStats?.hasAnyEstimate ? Number(taskStats.estimatedHours.toFixed(2)) : null,
      unestimated_task_count: taskStats?.unestimatedCount ?? 0,
      actual_logged_seconds: timeAgg.totalFinalizedSeconds,
      running_timer_count: timeAgg.runningTimerCount,
      native_total_capacity: snap ? Number(snap.total_capacity_hours) : null,
      native_utilization_pct: snap ? snap.utilization_percentage : null,
      native_unavailable_reason: unavailableReason,
      time_data_available: snap ? snap.time_data_available : null,
      availability_status: availabilityStatus,
      last_synced_at: member.last_synced_at,
    };
  });

  const history = ((runsRes.data ?? []) as KlaarinWorkloadSyncRun[]).map((run) =>
    run.status === "running" && Date.parse(run.lease_until) <= Date.now()
      ? { ...run, status: "failed" as const, stage: "finished" as const, error: "timeout" as const, finished_at: run.lease_until }
      : run,
  );

  const lastByKind = (kind: KlaarinWorkloadSyncRun["sync_kind"]) =>
    history.find((run) => run.sync_kind === kind && run.status === "succeeded")?.finished_at ?? null;

  return {
    periodFrom,
    periodTo,
    teams,
    selectedTeamIds,
    resolvedTeamIds,
    members,
    holidays: (holidaysRes.data ?? []) as KlaarinCalendarHolidayRow[],
    settings: firstSnapshot
      ? {
          workingHoursPerDay: Number(firstSnapshot.working_hours_per_day),
          workingDaysPerMonth: firstSnapshot.working_days_per_month,
          totalMonthlyHours: Number(firstSnapshot.total_monthly_hours),
          timeDataAvailable: firstSnapshot.time_data_available,
          retrievedAt: firstSnapshot.retrieved_at,
        }
      : null,
    history,
    lastTeamSyncAt: lastByKind("teams"),
    lastTimeSyncAt: lastByKind("time_logs"),
    lastWorkloadSyncAt: lastByKind("workload"),
    lastCalendarSyncAt: lastByKind("calendar"),
  };
}

export async function saveSelectedTeams(teamIds: number[]) {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();
  const selectedSet = new Set(teamIds);
  const { data: existing, error: fetchError } = await db
    .from(teamsTable)
    .select("external_team_id")
    .eq("workspace_id", workspaceId);
  if (fetchError) throw new KlaarinFailure("workload_storage");

  const validSelected = (existing ?? [])
    .map((row) => row.external_team_id)
    .filter((id) => selectedSet.has(id));
  if (selectedSet.size > 0 && validSelected.length === 0) {
    throw new KlaarinFailure("task_mapping");
  }

  const clearRes = await db
    .from(teamsTable)
    .update({ is_selected: false })
    .eq("workspace_id", workspaceId);
  if (clearRes.error) throw new KlaarinFailure("workload_storage");

  if (validSelected.length > 0) {
    const setRes = await db
      .from(teamsTable)
      .update({ is_selected: true })
      .eq("workspace_id", workspaceId)
      .in("external_team_id", validSelected);
    if (setRes.error) throw new KlaarinFailure("workload_storage");
  }
}

async function beginSyncRun(params: {
  workspaceId: string;
  syncKind: KlaarinWorkloadSyncRun["sync_kind"];
  grantId: string;
  userId: string;
  teamIds?: number[];
  periodFrom?: string | null;
  periodTo?: string | null;
}): Promise<{ id: string; finishSuccess: (counts: { pages: number; retrieved: number; processed: number; details?: Record<string, unknown> }) => Promise<KlaarinWorkloadSyncRun>; updateProgress: (patch: Partial<KlaarinWorkloadSyncRun>) => Promise<void>; finishError: (code: KlaarinErrorCode) => Promise<void> }> {
  const db = createSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  await db.from(runsTable)
    .update({ status: "failed", stage: "finished", error: "timeout", finished_at: nowIso })
    .eq("workspace_id", params.workspaceId)
    .eq("sync_kind", params.syncKind)
    .eq("status", "running")
    .lte("lease_until", nowIso);

  const { data: created, error } = await db
    .from(runsTable)
    .insert({
      workspace_id: params.workspaceId,
      sync_kind: params.syncKind,
      grant_id: params.grantId,
      requested_by: params.userId,
      team_ids: params.teamIds ?? [],
      period_from: params.periodFrom ?? null,
      period_to: params.periodTo ?? null,
    })
    .select(runFields)
    .single();

  if (error || !created) normalizePgError(error);
  const runId = created.id as string;

  return {
    id: runId,
    async updateProgress(patch) {
      await db
        .from(runsTable)
        .update({
          ...patch,
          lease_until: new Date(Date.now() + 90_000).toISOString(),
        })
        .eq("workspace_id", params.workspaceId)
        .eq("id", runId)
        .eq("status", "running");
    },
    async finishSuccess(counts) {
      const { data, error: finishErr } = await db
        .from(runsTable)
        .update({
          status: "succeeded",
          stage: "finished",
          finished_at: new Date().toISOString(),
          pages: counts.pages,
          retrieved: counts.retrieved,
          processed: counts.processed,
          details: counts.details ?? null,
          error: null,
        })
        .eq("workspace_id", params.workspaceId)
        .eq("id", runId)
        .select(runFields)
        .single();
      if (finishErr || !data) throw new KlaarinFailure("workload_storage");
      return data as KlaarinWorkloadSyncRun;
    },
    async finishError(code) {
      await db
        .from(runsTable)
        .update({
          status: "failed",
          stage: "finished",
          finished_at: new Date().toISOString(),
          error: code,
        })
        .eq("workspace_id", params.workspaceId)
        .eq("id", runId)
        .eq("status", "running");
    },
  };
}

export async function syncKlaarinTeamDirectory(
  userId: string,
  configuration: { workspaceId: string; encryptionKey: Buffer },
): Promise<KlaarinWorkloadSyncRun> {
  const { workspaceId } = configuration;
  const saved = await savedKlaarinConnection();
  const { saved: activeSaved } = await resolveKlaarinAccess(saved, configuration);
  const run = await beginSyncRun({
    workspaceId,
    syncKind: "teams",
    grantId: activeSaved.grant_id,
    userId,
  });

  try {
    await run.updateProgress({ stage: "retrieving" });
    const result = await withKlaarinAccess(
      activeSaved,
      configuration,
      (activeToken) => readKlaarinTeams(activeToken, workspaceId),
    );
    const { teams, memberships, members } = result.result;

    await run.updateProgress({ stage: "saving", pages: teams.length + 1, retrieved: members.length });
    const db = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    const { data: existingTeams, error: existingErr } = await db
      .from(teamsTable)
      .select("external_team_id,is_selected")
      .eq("workspace_id", workspaceId);
    if (existingErr) throw new KlaarinFailure("workload_storage");

    const selectedSet = new Set(
      (existingTeams ?? []).filter((t) => t.is_selected).map((t) => t.external_team_id),
    );

    if (teams.length > 0) {
      const { error: upsertTeamsErr } = await db.from(teamsTable).upsert(
        teams.map((team) => ({
          workspace_id: workspaceId,
          external_team_id: team.id,
          name: team.name,
          parent_team_id: team.parentId,
          is_selected: selectedSet.has(team.id),
          external_created_at: team.createdAt,
          external_updated_at: team.updatedAt,
          last_synced_at: nowIso,
        })),
        { onConflict: "workspace_id,external_team_id" },
      );
      if (upsertTeamsErr) throw new KlaarinFailure("workload_storage");
    }

    const activeTeamIds = new Set(teams.map((t) => t.id));
    const removedTeamIds = (existingTeams ?? [])
      .map((t) => t.external_team_id)
      .filter((id) => !activeTeamIds.has(id));
    if (removedTeamIds.length > 0) {
      const { error: delTeamsErr } = await db
        .from(teamsTable)
        .delete()
        .eq("workspace_id", workspaceId)
        .in("external_team_id", removedTeamIds);
      if (delTeamsErr) throw new KlaarinFailure("workload_storage");
    }

    if (members.length > 0) {
      const { error: upsertMembersErr } = await db.from(membersTable).upsert(
        members.map((member) => ({
          workspace_id: workspaceId,
          external_user_id: member.externalUserId,
          display_name: member.displayName,
          workspace_role: member.workspaceRole,
          is_active: member.isActive,
          last_synced_at: nowIso,
        })),
        { onConflict: "workspace_id,external_user_id" },
      );
      if (upsertMembersErr) throw new KlaarinFailure("workload_storage");
    }

    const { error: clearMemErr } = await db.from(membershipsTable).delete().eq("workspace_id", workspaceId);
    if (clearMemErr) throw new KlaarinFailure("workload_storage");
    if (memberships.length > 0) {
      const { error: insMemErr } = await db.from(membershipsTable).insert(
        memberships.map((m) => ({
          workspace_id: workspaceId,
          external_team_id: m.teamId,
          external_user_id: m.userId,
          team_role: m.role,
          joined_at: m.joinedAt,
          last_synced_at: nowIso,
        })),
      );
      if (insMemErr) throw new KlaarinFailure("workload_storage");
    }

    return await run.finishSuccess({
      pages: teams.length + 1,
      retrieved: members.length,
      processed: memberships.length,
      details: { teams: teams.length, members: members.length, memberships: memberships.length },
    });
  } catch (error) {
    const code: KlaarinErrorCode = error instanceof KlaarinFailure ? error.code : "workload_storage";
    await run.finishError(code);
    throw new KlaarinFailure(code);
  }
}

export async function syncKlaarinTimeLogs(
  params: { periodFrom: string; periodTo: string; externalProjectId?: number },
  userId: string,
  configuration: { workspaceId: string; encryptionKey: Buffer },
  onProgress?: (run: KlaarinWorkloadSyncRun) => void,
): Promise<KlaarinWorkloadSyncRun> {
  const { workspaceId } = configuration;
  const db = createSupabaseAdminClient();
  const [teamsRes, membershipsRes, linksRes] = await Promise.all([
    db.from(teamsTable).select("external_team_id,parent_team_id,is_selected").eq("workspace_id", workspaceId),
    db.from(membershipsTable).select("external_team_id,external_user_id").eq("workspace_id", workspaceId),
    db.from(taskLinksTable).select("external_project_id,project_id").eq("workspace_id", workspaceId),
  ]);
  if (teamsRes.error || membershipsRes.error || linksRes.error) throw new KlaarinFailure("workload_storage");

  const teams = (teamsRes.data ?? []) as Pick<KlaarinTeamRecord, "external_team_id" | "parent_team_id" | "is_selected">[];
  const selectedIds = teams.filter((t) => t.is_selected).map((t) => t.external_team_id);
  const resolvedTeamIds = selectedIds.length > 0
    ? resolveDescendantTeamIds(teams, selectedIds)
    : teams.map((t) => t.external_team_id);
  const resolvedSet = new Set(resolvedTeamIds);
  const targetUserIds = [...new Set(
    (membershipsRes.data ?? [])
      .filter((m) => resolvedTeamIds.length === 0 || resolvedSet.has(m.external_team_id))
      .map((m) => m.external_user_id),
  )];

  const saved = await savedKlaarinConnection();
  const { saved: activeSaved } = await resolveKlaarinAccess(saved, configuration);
  const run = await beginSyncRun({
    workspaceId,
    syncKind: "time_logs",
    grantId: activeSaved.grant_id,
    userId,
    teamIds: resolvedTeamIds,
    periodFrom: params.periodFrom,
    periodTo: params.periodTo,
  });

  try {
    await run.updateProgress({ stage: "retrieving" });
    const result = await withKlaarinAccess(
      activeSaved,
      configuration,
      (token) => readKlaarinTimeReportEntries(
        token,
        workspaceId,
        {
          periodFrom: params.periodFrom,
          periodTo: params.periodTo,
          userIds: targetUserIds.length > 0 ? targetUserIds : undefined,
          projectIds: params.externalProjectId ? [params.externalProjectId] : undefined,
        },
        async (pages, retrieved) => {
          await run.updateProgress({ stage: "retrieving", pages, retrieved });
          onProgress?.({
            id: run.id,
            sync_kind: "time_logs",
            team_ids: resolvedTeamIds,
            period_from: params.periodFrom,
            period_to: params.periodTo,
            started_at: new Date().toISOString(),
            finished_at: null,
            lease_until: new Date(Date.now() + 90_000).toISOString(),
            status: "running",
            stage: "retrieving",
            pages,
            retrieved,
            processed: 0,
            details: null,
            error: null,
          });
        },
      ),
    );

    const { entries, pages } = result.result;
    await run.updateProgress({ stage: "saving", pages, retrieved: entries.length });

    const projectMap = new Map((linksRes.data ?? []).map((link) => [link.external_project_id, link.project_id]));
    const nowIso = new Date().toISOString();

    if (entries.length > 0) {
      const payloadRows = entries.map((entry) => ({
        workspace_id: workspaceId,
        external_entry_id: entry.id,
        external_user_id: entry.userId,
        external_task_id: entry.taskId,
        external_project_id: entry.projectId,
        project_id: entry.projectId ? (projectMap.get(entry.projectId) ?? null) : null,
        start_at: entry.startAt,
        end_at: entry.endAt,
        duration_seconds: entry.durationSeconds,
        is_running: entry.isRunning,
        task_is_archived: entry.taskIsArchived,
        removed_at: null,
        last_synced_at: nowIso,
      }));

      for (let i = 0; i < payloadRows.length; i += 500) {
        const { error: upsertErr } = await db
          .from(entriesTable)
          .upsert(payloadRows.slice(i, i + 500), { onConflict: "workspace_id,external_entry_id" });
        if (upsertErr) throw new KlaarinFailure("workload_storage");
      }
    }

    // Reconcile missing entries only when syncing an unfiltered complete time report over the selected users/date window.
    let removedCount = 0;
    if (!params.externalProjectId && targetUserIds.length > 0) {
      const { startIso, endIso } = toJakartaUtcRange(params.periodFrom, params.periodTo);
      const returnedIds = new Set(entries.map((entry) => entry.id));
      const { data: existingWindow, error: existingWinErr } = await db
        .from(entriesTable)
        .select("external_entry_id")
        .eq("workspace_id", workspaceId)
        .in("external_user_id", targetUserIds)
        .gte("start_at", startIso)
        .lte("start_at", endIso)
        .is("removed_at", null);
      if (existingWinErr) throw new KlaarinFailure("workload_storage");

      const toMarkRemoved = (existingWindow ?? [])
        .map((row) => row.external_entry_id)
        .filter((id) => !returnedIds.has(id));
      if (toMarkRemoved.length > 0) {
        const { error: markErr } = await db
          .from(entriesTable)
          .update({ removed_at: nowIso, last_synced_at: nowIso })
          .eq("workspace_id", workspaceId)
          .in("external_entry_id", toMarkRemoved);
        if (markErr) throw new KlaarinFailure("workload_storage");
        removedCount = toMarkRemoved.length;
      }
    }

    const finalized = await run.finishSuccess({
      pages,
      retrieved: entries.length,
      processed: entries.length,
      details: {
        entries: entries.length,
        runningTimers: entries.filter((e) => e.isRunning).length,
        removedMarked: removedCount,
      },
    });
    onProgress?.(finalized);
    return finalized;
  } catch (error) {
    const code: KlaarinErrorCode = error instanceof KlaarinFailure ? error.code : "workload_storage";
    await run.finishError(code);
    throw new KlaarinFailure(code);
  }
}

export async function syncKlaarinWorkload(
  params: { mode: "daily" | "monthly"; periodFrom: string; periodTo: string; externalProjectId?: number },
  userId: string,
  configuration: { workspaceId: string; encryptionKey: Buffer },
): Promise<KlaarinWorkloadSyncRun> {
  const { workspaceId } = configuration;
  const db = createSupabaseAdminClient();
  const { data: teamsData, error: teamsErr } = await db
    .from(teamsTable)
    .select("external_team_id,parent_team_id,is_selected")
    .eq("workspace_id", workspaceId);
  if (teamsErr) throw new KlaarinFailure("workload_storage");

  const teams = (teamsData ?? []) as Pick<KlaarinTeamRecord, "external_team_id" | "parent_team_id" | "is_selected">[];
  const selectedIds = teams.filter((t) => t.is_selected).map((t) => t.external_team_id);
  const resolvedTeamIds = selectedIds.length > 0
    ? resolveDescendantTeamIds(teams, selectedIds)
    : [];
  const teamFilter = resolvedTeamIds.length > 0 ? resolvedTeamIds.join(",") : "all";

  const saved = await savedKlaarinConnection();
  const { saved: activeSaved } = await resolveKlaarinAccess(saved, configuration);
  const run = await beginSyncRun({
    workspaceId,
    syncKind: "workload",
    grantId: activeSaved.grant_id,
    userId,
    teamIds: resolvedTeamIds,
    periodFrom: params.periodFrom,
    periodTo: params.periodTo,
  });

  try {
    await run.updateProgress({ stage: "retrieving" });
    const completed = await withKlaarinAccess(
      activeSaved,
      configuration,
      (token) => readKlaarinWorkloadSnapshot(token, workspaceId, {
        mode: params.mode,
        periodFrom: params.periodFrom,
        periodTo: params.periodTo,
        teamIds: resolvedTeamIds.length > 0 ? resolvedTeamIds : undefined,
        externalProjectId: params.externalProjectId,
      }),
    );

    const snapshot = completed.result;
    await run.updateProgress({ stage: "saving", pages: 1, retrieved: snapshot.workloads.length });
    const nowIso = new Date().toISOString();

    if (snapshot.workloads.length > 0) {
      const rows = snapshot.workloads.map((w) => ({
        workspace_id: workspaceId,
        external_user_id: w.userId,
        display_name: w.userName,
        workspace_role: w.role,
        period_mode: snapshot.settings.mode,
        period_from: params.periodFrom,
        period_to: params.periodTo,
        team_filter: teamFilter,
        external_project_id: params.externalProjectId ?? 0,
        task_count: w.taskCount,
        todo_count: w.todoCount,
        in_progress_count: w.inProgressCount,
        internal_review_count: w.internalReviewCount,
        client_review_count: w.clientReviewCount,
        completed_count: w.completedCount,
        todo_hours: w.todoHours,
        in_progress_hours: w.inProgressHours,
        internal_review_hours: w.internalReviewHours,
        client_review_hours: w.clientReviewHours,
        completed_hours: w.completedHours,
        active_hours: w.activeHours,
        remaining_hours: w.remainingHours,
        total_capacity_hours: w.totalCapacity,
        utilization_percentage: w.utilizationPercentage,
        unavailable_reason: w.unavailableReason,
        working_hours_per_day: snapshot.settings.workingHoursPerDay,
        working_days_per_month: snapshot.settings.workingDaysPerMonth,
        total_monthly_hours: snapshot.settings.totalMonthlyHours,
        time_data_available: snapshot.timeDataAvailable,
        retrieved_at: nowIso,
      }));
      const { error: upsertErr } = await db
        .from(snapshotsTable)
        .upsert(rows, {
          onConflict: "workspace_id,external_user_id,period_mode,period_from,period_to,team_filter,external_project_id",
        });
      if (upsertErr) throw new KlaarinFailure("workload_storage");
    }

    return await run.finishSuccess({
      pages: 1,
      retrieved: snapshot.workloads.length,
      processed: snapshot.workloads.length,
      details: {
        timeDataAvailable: snapshot.timeDataAvailable,
        workingHoursPerDay: snapshot.settings.workingHoursPerDay,
        workingDaysPerMonth: snapshot.settings.workingDaysPerMonth,
      },
    });
  } catch (error) {
    const code: KlaarinErrorCode = error instanceof KlaarinFailure ? error.code : "workload_storage";
    await run.finishError(code);
    throw new KlaarinFailure(code);
  }
}

export async function syncKlaarinCalendar(
  params: { periodFrom: string; periodTo: string },
  userId: string,
  configuration: { workspaceId: string; encryptionKey: Buffer },
): Promise<KlaarinWorkloadSyncRun> {
  const { workspaceId } = configuration;
  const saved = await savedKlaarinConnection();
  const { saved: activeSaved } = await resolveKlaarinAccess(saved, configuration);
  const run = await beginSyncRun({
    workspaceId,
    syncKind: "calendar",
    grantId: activeSaved.grant_id,
    userId,
    periodFrom: params.periodFrom,
    periodTo: params.periodTo,
  });

  try {
    await run.updateProgress({ stage: "retrieving" });
    const completed = await withKlaarinAccess(
      activeSaved,
      configuration,
      (token) => readKlaarinPersistedHolidays(token, workspaceId, {
        from: params.periodFrom,
        to: params.periodTo,
      }),
    );

    const holidays = completed.result;
    await run.updateProgress({ stage: "saving", pages: 1, retrieved: holidays.length });
    const db = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    const { error: delErr } = await db
      .from(holidaysTable)
      .delete()
      .eq("workspace_id", workspaceId)
      .gte("holiday_date", params.periodFrom)
      .lte("holiday_date", params.periodTo);
    if (delErr) throw new KlaarinFailure("workload_storage");

    if (holidays.length > 0) {
      const { error: insErr } = await db.from(holidaysTable).insert(
        holidays.map((holiday) => ({
          workspace_id: workspaceId,
          holiday_date: holiday.date,
          name: holiday.name,
          external_holiday_id: holiday.id,
          source: "klaarin",
          last_synced_at: nowIso,
        })),
      );
      if (insErr) throw new KlaarinFailure("workload_storage");
    }

    return await run.finishSuccess({
      pages: 1,
      retrieved: holidays.length,
      processed: holidays.length,
      details: { holidays: holidays.length },
    });
  } catch (error) {
    const code: KlaarinErrorCode = error instanceof KlaarinFailure ? error.code : "workload_storage";
    await run.finishError(code);
    throw new KlaarinFailure(code);
  }
}
