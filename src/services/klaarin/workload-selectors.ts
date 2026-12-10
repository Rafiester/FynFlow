import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { getKlaarinConfiguration } from "./connection";
import { KlaarinFailure } from "./oauth";
import {
  MONTHLY_WORKLOAD_TARGET_PCT, aggregatePeriodTimeEntries, extractSyncedTaskHours,
  getCurrentJakartaMonthBounds, resolveDescendantTeamIds, resolveMonthTargetBaseline,
  toJakartaUtcRange,
} from "@/lib/calculations/klaarin-workload";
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

  if (
    teamsRes.error || membersRes.error || membershipsRes.error || entriesRes.error ||
    snapshotsRes.error || holidaysRes.error || tasksRes.error
  ) {
    throw new KlaarinFailure("workload_storage");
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

  const snapByUser = new Map<string, (typeof snapshotsRes.data)[number]>();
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
