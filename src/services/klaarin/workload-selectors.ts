import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { getKlaarinConfiguration } from "./connection";
import { KlaarinFailure } from "./oauth";
import { classifyPostgrestStorageError } from "./storage-diagnostics";
import {
  MONTHLY_WORKLOAD_TARGET_PCT, aggregatePeriodTimeEntries, extractSyncedTaskHours,
  getCurrentJakartaMonthBounds, resolveDescendantTeamIds, resolveMonthTargetBaseline,
  toJakartaUtcRange,
} from "@/lib/calculations/klaarin-workload";
import {
  computeKlaarinWorkloadDashboard, resolveWorkloadPeriodBounds,
  type DashboardCalcSnapshot, type DashboardCalcTask, type DashboardCalcTimeEntry,
} from "@/lib/calculations/klaarin-workload-dashboard";
import type { WorkloadDashboardQuery, WorkloadDashboardResponse } from "@/features/klaarin/workload-dashboard-model";
import type { KlaarinTeamRecord } from "@/features/klaarin/workload-model";
import type { WeekBucketNumber } from "@/types/domain";

export interface Phase4BMemberWorkloadData {
  externalUserId: string;
  displayName: string | null;
  workspaceRole: string | null;
  teamIds: number[];
  dailyActualHours: Record<string, number>;
  weeklyActualHours: Record<WeekBucketNumber, number>;
  monthlyActualHours: number | null;
  runningTimerCount: number;
  estimatedHours: number | null;
  unestimatedTaskCount: number;
  hasMissingTimeLogs: boolean;
  nativeWorkload: {
    taskCount: number;
    activeHours: number;
    remainingHours: number;
    totalCapacityHours: number;
    utilizationPercentage: number;
    unavailableReason: "leave" | "holiday" | null;
    timeDataAvailable: boolean;
  } | null;
  targetBaseline: {
    targetPct: number;
    fullMonthTargetHours: number;
    monthToDateExpectedHours: number;
    actualUtilizationPct: number | null;
    estimatedUtilizationPct: number | null;
    remainingActualHoursToTarget: number | null;
  };
}

export interface Phase4BSyncedWorkloadDataset {
  periodFrom: string;
  periodTo: string;
  targetPct: number;
  calendarSettings: {
    workingHoursPerDay: number;
    workingDaysPerMonth: number;
    totalMonthlyHours: number;
  } | null;
  holidays: { date: string; name: string }[];
  members: Phase4BMemberWorkloadData[];
}

/**
 * Reusable Phase 4B server-side selector exposing synchronized Klaarin team members,
 * separated daily/weekly/monthly actual time, estimated hours, native workload, holidays,
 * and monthly 70% target baselines without altering Phase 01 calculations.
 */
export async function readSyncedTeamWorkloadForPhase4B(params: {
  periodFrom?: string;
  periodTo?: string;
  elapsedCapacityFraction?: number;
} = {}): Promise<Phase4BSyncedWorkloadDataset> {
  const { workspaceId } = getKlaarinConfiguration();
  const defaults = getCurrentJakartaMonthBounds();
  const periodFrom = params.periodFrom ?? defaults.periodFrom;
  const periodTo = params.periodTo ?? defaults.periodTo;
  const { startIso, endIso } = toJakartaUtcRange(periodFrom, periodTo);
  const targetYear = Number(periodFrom.slice(0, 4));
  const targetMonth = Number(periodFrom.slice(5, 7));

  const db = createSupabaseAdminClient();
  const [teamsRes, membersRes, membershipsRes, entriesRes, snapshotsRes, holidaysRes, tasksRes] =
    await Promise.all([
      db.from("klaarin_teams").select("external_team_id,parent_team_id,is_selected").eq("workspace_id", workspaceId),
      db.from("klaarin_team_members").select("external_user_id,display_name,workspace_role,is_active").eq("workspace_id", workspaceId),
      db.from("klaarin_team_memberships").select("external_team_id,external_user_id").eq("workspace_id", workspaceId),
      db.from("klaarin_time_entries")
        .select("external_user_id,start_at,end_at,duration_seconds,is_running")
        .eq("workspace_id", workspaceId)
        .is("removed_at", null)
        .lte("start_at", endIso)
        .or(`end_at.gte.${startIso},end_at.is.null`),
      db.from("klaarin_workload_snapshots")
        .select("external_user_id,task_count,active_hours,remaining_hours,total_capacity_hours,utilization_percentage,unavailable_reason,working_hours_per_day,working_days_per_month,total_monthly_hours,time_data_available,retrieved_at")
        .eq("workspace_id", workspaceId)
        .eq("period_from", periodFrom)
        .eq("period_to", periodTo)
        .order("retrieved_at", { ascending: false }),
      db.from("klaarin_calendar_holidays")
        .select("holiday_date,name")
        .eq("workspace_id", workspaceId)
        .gte("holiday_date", periodFrom)
        .lte("holiday_date", periodTo)
        .order("holiday_date"),
      db.from("klaarin_task_directory")
        .select("payload")
        .eq("workspace_id", workspaceId)
        .not("payload", "is", null),
    ]);

  const phase4Check = [
    ["klaarin_teams", teamsRes],
    ["klaarin_team_members", membersRes],
    ["klaarin_team_memberships", membershipsRes],
    ["klaarin_time_entries", entriesRes],
    ["klaarin_workload_snapshots", snapshotsRes],
    ["klaarin_calendar_holidays", holidaysRes],
    ["klaarin_task_directory", tasksRes],
  ] as const;
  const firstPhase4Err = phase4Check.find(([, res]) => Boolean(res.error));
  if (firstPhase4Err) {
    throw new KlaarinFailure(classifyPostgrestStorageError(firstPhase4Err[1].error, "workload", firstPhase4Err[0]).code);
  }

  const teams = teamsRes.data ?? [];
  const selectedIds = teams.filter((t) => t.is_selected).map((t) => t.external_team_id);
  const resolvedTeamIds = selectedIds.length > 0
    ? new Set(resolveDescendantTeamIds(teams, selectedIds))
    : new Set(teams.map((t) => t.external_team_id));

  const teamIdsByUser = new Map<string, Set<number>>();
  for (const row of membershipsRes.data ?? []) {
    if (selectedIds.length > 0 && !resolvedTeamIds.has(row.external_team_id)) continue;
    const set = teamIdsByUser.get(row.external_user_id) ?? new Set<number>();
    set.add(row.external_team_id);
    teamIdsByUser.set(row.external_user_id, set);
  }

  const snapByUser = new Map<string, NonNullable<typeof snapshotsRes.data>[number]>();
  for (const row of snapshotsRes.data ?? []) {
    if (!snapByUser.has(row.external_user_id)) snapByUser.set(row.external_user_id, row);
  }
  const firstSnap = snapshotsRes.data?.[0];
  const workingHoursPerDay = firstSnap ? Number(firstSnap.working_hours_per_day) : 0;

  const estimatedByUser = new Map<string, { hours: number; hasEstimate: boolean; unestimatedCount: number }>();
  for (const row of tasksRes.data ?? []) {
    const payload = row.payload as Record<string, unknown> | null;
    if (!payload) continue;
    const assignee = payload.assignee as { id?: unknown } | null | undefined;
    const userId = typeof assignee?.id === "string" ? assignee.id : null;
    if (!userId) continue;
    const curr = estimatedByUser.get(userId) ?? { hours: 0, hasEstimate: false, unestimatedCount: 0 };
    const h = extractSyncedTaskHours(payload, workingHoursPerDay);
    if (h !== null) {
      curr.hours += h;
      curr.hasEstimate = true;
    } else {
      curr.unestimatedCount += 1;
    }
    estimatedByUser.set(userId, curr);
  }

  const entriesByUser = new Map<string, { startAt: string; endAt: string | null; durationSeconds: number | null; isRunning: boolean }[]>();
  for (const row of entriesRes.data ?? []) {
    const list = entriesByUser.get(row.external_user_id) ?? [];
    list.push({
      startAt: row.start_at,
      endAt: row.end_at,
      durationSeconds: row.duration_seconds,
      isRunning: row.is_running,
    });
    entriesByUser.set(row.external_user_id, list);
  }

  const members: Phase4BMemberWorkloadData[] = (membersRes.data ?? [])
    .filter((m) => selectedIds.length === 0 || teamIdsByUser.has(m.external_user_id))
    .map((m) => {
      const agg = aggregatePeriodTimeEntries(entriesByUser.get(m.external_user_id) ?? [], targetYear, targetMonth, periodFrom, periodTo);
      const snap = snapByUser.get(m.external_user_id);
      const est = estimatedByUser.get(m.external_user_id);
      const monthlyActualHours = agg.totalFinalizedSeconds !== null ? agg.totalFinalizedSeconds / 3600 : null;
      const estimatedHours = est?.hasEstimate ? est.hours : null;
      const monthlyCap = snap ? Number(snap.total_capacity_hours) : firstSnap ? Number(firstSnap.total_monthly_hours) : 0;
      const elapsedFraction = Math.max(0, Math.min(1, params.elapsedCapacityFraction ?? 1));

      return {
        externalUserId: m.external_user_id,
        displayName: m.display_name,
        workspaceRole: m.workspace_role,
        teamIds: [...(teamIdsByUser.get(m.external_user_id) ?? [])].sort((a, b) => a - b),
        dailyActualHours: Object.fromEntries(
          [...agg.dailySeconds.entries()].map(([day, secs]) => [day, secs / 3600]),
        ),
        weeklyActualHours: {
          1: agg.weeklySeconds[1] / 3600,
          2: agg.weeklySeconds[2] / 3600,
          3: agg.weeklySeconds[3] / 3600,
          4: agg.weeklySeconds[4] / 3600,
        },
        monthlyActualHours,
        runningTimerCount: agg.runningTimerCount,
        estimatedHours,
        unestimatedTaskCount: est?.unestimatedCount ?? 0,
        hasMissingTimeLogs: monthlyActualHours === null,
        nativeWorkload: snap
          ? {
              taskCount: snap.task_count,
              activeHours: Number(snap.active_hours),
              remainingHours: Number(snap.remaining_hours),
              totalCapacityHours: Number(snap.total_capacity_hours),
              utilizationPercentage: snap.utilization_percentage,
              unavailableReason: snap.unavailable_reason as "leave" | "holiday" | null,
              timeDataAvailable: snap.time_data_available,
            }
          : null,
        targetBaseline: resolveMonthTargetBaseline({
          monthlyCapacityHours: monthlyCap,
          elapsedCapacityHours: monthlyCap * elapsedFraction,
          actualLoggedHours: monthlyActualHours,
          estimatedHours,
          targetPct: MONTHLY_WORKLOAD_TARGET_PCT,
        }),
      };
    });

  return {
    periodFrom,
    periodTo,
    targetPct: MONTHLY_WORKLOAD_TARGET_PCT,
    calendarSettings: firstSnap
      ? {
          workingHoursPerDay: Number(firstSnap.working_hours_per_day),
          workingDaysPerMonth: firstSnap.working_days_per_month,
          totalMonthlyHours: Number(firstSnap.total_monthly_hours),
        }
      : null,
    holidays: (holidaysRes.data ?? []).map((h) => ({ date: h.holiday_date, name: h.name })),
    members,
  };
}

/**
 * Server-side bounded reader and aggregator for the Phase 4B Team Workload Dashboard.
 * Reads synchronized Phase 4A tables without transferring raw entries or secrets to the browser.
 */
export async function readKlaarinWorkloadDashboard(
  query: WorkloadDashboardQuery,
): Promise<WorkloadDashboardResponse> {
  const { workspaceId } = getKlaarinConfiguration();
  const period = resolveWorkloadPeriodBounds({
    mode: query.mode,
    from: query.from,
    to: query.to,
    week: query.week,
    cutoff: query.cutoff,
  });

  const queryFrom = period.periodFrom < period.monthFrom ? period.periodFrom : period.monthFrom;
  const queryTo = period.periodTo > period.monthTo ? period.periodTo : period.monthTo;
  const { startIso, endIso } = toJakartaUtcRange(queryFrom, queryTo);

  const db = createSupabaseAdminClient();
  const [
    settingsRes,
    connectionRes,
    teamsRes,
    membersRes,
    membershipsRes,
    entriesRes,
    snapshotsRes,
    holidaysRes,
    tasksRes,
    linksRes,
    projectsRes,
    runsRes,
  ] = await Promise.all([
    db.from("workspace_settings").select("settings").eq("id", "default").maybeSingle(),
    db.from("klaarin_mcp_connection").select("expires_at,checks,last_success").eq("workspace_id", "default").maybeSingle(),
    db.from("klaarin_teams")
      .select("workspace_id,external_team_id,name,parent_team_id,is_selected,external_created_at,external_updated_at,last_synced_at")
      .eq("workspace_id", workspaceId)
      .order("name"),
    db.from("klaarin_team_members")
      .select("external_user_id,display_name,workspace_role,is_active,last_synced_at")
      .eq("workspace_id", workspaceId)
      .order("display_name", { nullsFirst: false }),
    db.from("klaarin_team_memberships")
      .select("external_team_id,external_user_id")
      .eq("workspace_id", workspaceId),
    db.from("klaarin_time_entries")
      .select("external_entry_id,external_user_id,external_task_id,external_project_id,project_id,start_at,end_at,duration_seconds,is_running,task_is_archived")
      .eq("workspace_id", workspaceId)
      .is("removed_at", null)
      .lte("start_at", endIso)
      .or(`end_at.gte.${startIso},end_at.is.null`),
    db.from("klaarin_workload_snapshots")
      .select("external_user_id,display_name,workspace_role,period_mode,period_from,period_to,external_project_id,task_count,todo_hours,in_progress_hours,internal_review_hours,client_review_hours,completed_hours,active_hours,remaining_hours,total_capacity_hours,utilization_percentage,unavailable_reason,working_hours_per_day,working_days_per_month,total_monthly_hours,time_data_available,retrieved_at")
      .eq("workspace_id", workspaceId)
      .lte("period_from", queryTo)
      .gte("period_to", queryFrom)
      .order("retrieved_at", { ascending: false }),
    db.from("klaarin_calendar_holidays")
      .select("holiday_date,name,external_holiday_id,last_synced_at")
      .eq("workspace_id", workspaceId)
      .gte("holiday_date", queryFrom)
      .lte("holiday_date", queryTo)
      .order("holiday_date"),
    db.from("klaarin_task_directory")
      .select("external_task_id,external_project_id,project_id,payload")
      .eq("workspace_id", workspaceId)
      .not("payload", "is", null),
    db.from("klaarin_task_project_links")
      .select("project_id,external_project_id,external_project_name")
      .eq("workspace_id", workspaceId),
    db.from("projects")
      .select("id,code,name")
      .eq("is_archived", false),
    db.from("klaarin_workload_sync_runs")
      .select("sync_kind,status,finished_at,lease_until")
      .eq("workspace_id", workspaceId)
      .order("started_at", { ascending: false })
      .limit(30),
  ]);

  const wlCheck = [
    ["klaarin_teams", teamsRes],
    ["klaarin_team_members", membersRes],
    ["klaarin_team_memberships", membershipsRes],
    ["klaarin_time_entries", entriesRes],
    ["klaarin_workload_snapshots", snapshotsRes],
    ["klaarin_calendar_holidays", holidaysRes],
    ["klaarin_task_directory", tasksRes],
    ["klaarin_task_project_links", linksRes],
    ["projects", projectsRes],
    ["klaarin_workload_sync_runs", runsRes],
  ] as const;
  const firstWlErr = wlCheck.find(([, res]) => Boolean(res.error));
  if (firstWlErr) {
    throw new KlaarinFailure(classifyPostgrestStorageError(firstWlErr[1].error, "workload", firstWlErr[0]).code);
  }

  const wsSettings = (settingsRes.data?.settings ?? {}) as {
    workingCapacity?: { workingDays?: number[]; monthlyTargetPct?: number };
  };
  const monthlyTargetPct =
    typeof wsSettings.workingCapacity?.monthlyTargetPct === "number" &&
    wsSettings.workingCapacity.monthlyTargetPct >= 10 &&
    wsSettings.workingCapacity.monthlyTargetPct <= 100
      ? wsSettings.workingCapacity.monthlyTargetPct
      : MONTHLY_WORKLOAD_TARGET_PCT;
  const workingDays = Array.isArray(wsSettings.workingCapacity?.workingDays)
    ? wsSettings.workingCapacity!.workingDays
    : undefined;

  const projectById = new Map((projectsRes.data ?? []).map((p) => [p.id, p]));
  const projectLinks = (linksRes.data ?? []).map((l) => ({
    ...l,
    localName: projectById.get(l.project_id)?.name,
    localCode: projectById.get(l.project_id)?.code,
  }));

  const conn = connectionRes.data as {
    expires_at: string | null;
    checks?: { error?: string | null }[];
    last_success?: { workspaceId?: string; refreshCapable?: boolean } | null;
  } | null;
  const latestCheckErr = conn?.checks?.[0]?.error ?? null;
  const accessExpired = Boolean(conn?.expires_at && Date.parse(conn.expires_at) <= Date.now());
  const klaarinConnected = Boolean(
    conn?.last_success?.workspaceId === workspaceId &&
    !latestCheckErr &&
    (!accessExpired || conn.last_success?.refreshCapable),
  );

  const runs = runsRes.data ?? [];
  const lastRunAt = (kind: "teams" | "time_logs" | "workload" | "calendar") =>
    runs.find((r) => r.sync_kind === kind && r.status === "succeeded")?.finished_at ?? null;

  return computeKlaarinWorkloadDashboard({
    mode: period.mode,
    periodFrom: period.periodFrom,
    periodTo: period.periodTo,
    monthFrom: period.monthFrom,
    monthTo: period.monthTo,
    cutoffDate: period.cutoffDate,
    weekBucket: period.weekBucket,
    periodLabel: period.periodLabel,
    teamIdFilter: query.teamId ?? null,
    memberIdFilter: query.memberId ?? null,
    projectFilter: query.project ?? "all",
    drilldownMemberId: query.memberId ?? null,
    monthlyTargetPct,
    workingDays,
    klaarinConnected,
    teams: (teamsRes.data ?? []) as KlaarinTeamRecord[],
    members: membersRes.data ?? [],
    memberships: membershipsRes.data ?? [],
    timeEntries: (entriesRes.data ?? []) as DashboardCalcTimeEntry[],
    snapshots: (snapshotsRes.data ?? []) as DashboardCalcSnapshot[],
    holidays: holidaysRes.data ?? [],
    tasks: (tasksRes.data ?? []) as DashboardCalcTask[],
    projectLinks,
    freshness: {
      lastTeamSyncAt: lastRunAt("teams"),
      lastTimeSyncAt: lastRunAt("time_logs"),
      lastWorkloadSyncAt: lastRunAt("workload"),
      lastCalendarSyncAt: lastRunAt("calendar"),
    },
  });
}
