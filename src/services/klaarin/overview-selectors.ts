import { createSupabaseAdminClient } from "@/lib/supabase/server";
import type { ManagementOverviewQuery, ManagementOverviewResponse } from "@/features/overview/dashboard-model";
import type { KlaarinTeamRecord } from "@/features/klaarin/workload-model";
import { MONTHLY_WORKLOAD_TARGET_PCT, toJakartaUtcRange } from "@/lib/calculations/klaarin-workload";
import { resolveWorkloadPeriodBounds, type DashboardCalcSnapshot, type DashboardCalcTask, type DashboardCalcTimeEntry } from "@/lib/calculations/klaarin-workload-dashboard";
import { computeManagementOverview, type OverviewProjectInput } from "@/lib/calculations/management-overview";
import { getKlaarinConfiguration } from "./connection";
import { KlaarinFailure } from "./oauth";

/**
 * Server-side bounded reader and typed selector for Phase 6A Management Overview
 * and Phase 6B Executive Reporting. Reads synchronized tables strictly server-side.
 */
export async function readManagementOverviewDataset(
  query: ManagementOverviewQuery,
): Promise<ManagementOverviewResponse> {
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
    projectsRes,
    linksRes,
    tasksRes,
    taskRunRes,
    teamsRes,
    membersRes,
    membershipsRes,
    entriesRes,
    snapshotsRes,
    holidaysRes,
    workloadRunsRes,
    scheduledRunRes,
  ] = await Promise.all([
    db.from("workspace_settings").select("settings").eq("id", "default").maybeSingle(),
    db.from("klaarin_mcp_connection").select("expires_at,checks,last_success").eq("workspace_id", "default").maybeSingle(),
    db.from("projects").select("id,code,name,status,is_archived,sync_start_date,last_updated_at").order("name"),
    db.from("klaarin_task_project_links").select("project_id,external_project_id,external_project_name").eq("workspace_id", workspaceId),
    db.from("klaarin_task_directory").select("external_task_id,external_project_id,project_id,payload").eq("workspace_id", workspaceId).not("payload", "is", null),
    db.from("klaarin_task_sync_runs").select("finished_at").eq("workspace_id", workspaceId).eq("status", "succeeded").order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("klaarin_teams").select("workspace_id,external_team_id,name,parent_team_id,is_selected,external_created_at,external_updated_at,last_synced_at").eq("workspace_id", workspaceId).order("name"),
    db.from("klaarin_team_members").select("external_user_id,display_name,workspace_role,is_active,last_synced_at").eq("workspace_id", workspaceId).order("display_name", { nullsFirst: false }),
    db.from("klaarin_team_memberships").select("external_team_id,external_user_id").eq("workspace_id", workspaceId),
    db.from("klaarin_time_entries").select("external_entry_id,external_user_id,external_task_id,external_project_id,project_id,start_at,end_at,duration_seconds,is_running,task_is_archived").eq("workspace_id", workspaceId).is("removed_at", null).lte("start_at", endIso).or(`end_at.gte.${startIso},end_at.is.null`),
    db.from("klaarin_workload_snapshots").select("external_user_id,display_name,workspace_role,period_mode,period_from,period_to,external_project_id,task_count,todo_hours,in_progress_hours,internal_review_hours,client_review_hours,completed_hours,active_hours,remaining_hours,total_capacity_hours,utilization_percentage,unavailable_reason,working_hours_per_day,working_days_per_month,total_monthly_hours,time_data_available,retrieved_at").eq("workspace_id", workspaceId).lte("period_from", queryTo).gte("period_to", queryFrom).order("retrieved_at", { ascending: false }),
    db.from("klaarin_calendar_holidays").select("holiday_date,name,external_holiday_id,last_synced_at").eq("workspace_id", workspaceId).gte("holiday_date", queryFrom).lte("holiday_date", queryTo).order("holiday_date"),
    db.from("klaarin_workload_sync_runs").select("sync_kind,status,finished_at").eq("workspace_id", workspaceId).eq("status", "succeeded").order("finished_at", { ascending: false }).limit(30),
    db.from("klaarin_scheduled_sync_runs").select("status").eq("workspace_id", workspaceId).order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  if (
    projectsRes.error || linksRes.error || tasksRes.error || taskRunRes.error ||
    teamsRes.error || membersRes.error || membershipsRes.error || entriesRes.error ||
    snapshotsRes.error || holidaysRes.error || workloadRunsRes.error
  ) {
    throw new KlaarinFailure("workload_storage");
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

  const projects = (projectsRes.data ?? []) as OverviewProjectInput[];
  const projectById = new Map(projects.map((p) => [p.id, p]));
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
  const refreshCapable = Boolean(conn?.last_success?.refreshCapable);
  const klaarinConnected = Boolean(
    conn?.last_success?.workspaceId === workspaceId &&
    !latestCheckErr &&
    (!accessExpired || refreshCapable),
  );
  const requiresReauthorization = Boolean(
    latestCheckErr === "expired" ||
    latestCheckErr === "authentication" ||
    (conn?.expires_at && accessExpired && !refreshCapable),
  );

  const wlRuns = workloadRunsRes.data ?? [];
  const lastWorkloadRunAt = (kind: "teams" | "time_logs" | "workload" | "calendar") =>
    wlRuns.find((r) => r.sync_kind === kind)?.finished_at ?? null;

  const latestSchedStatus = !scheduledRunRes.error && scheduledRunRes.data?.status
    ? (scheduledRunRes.data.status as "succeeded" | "partial" | "failed" | "skipped" | "running")
    : "none";

  return computeManagementOverview({
    workloadInput: {
      mode: period.mode,
      periodFrom: period.periodFrom,
      periodTo: period.periodTo,
      monthFrom: period.monthFrom,
      monthTo: period.monthTo,
      cutoffDate: period.cutoffDate,
      weekBucket: period.weekBucket,
      periodLabel: period.periodLabel,
      teamIdFilter: query.teamId ?? null,
      memberIdFilter: query.assigneeId ?? null,
      projectFilter: query.project ?? "all",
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
        lastTeamSyncAt: lastWorkloadRunAt("teams"),
        lastTimeSyncAt: lastWorkloadRunAt("time_logs"),
        lastWorkloadSyncAt: lastWorkloadRunAt("workload"),
        lastCalendarSyncAt: lastWorkloadRunAt("calendar"),
      },
    },
    projects,
    lastTaskSyncAt: taskRunRes.data?.finished_at ?? null,
    latestScheduledSyncStatus: latestSchedStatus,
    requiresReauthorization,
    upcomingDays: query.upcomingDays,
    reviewStaleDays: query.reviewStaleDays,
    projectDetailId: query.projectDetailId ?? null,
    assigneeIdFilter: query.assigneeId ?? null,
  });
}
