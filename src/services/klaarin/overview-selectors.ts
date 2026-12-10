import { createSupabaseAdminClient } from "@/lib/supabase/server";
import {
  missingKlaarinWorkloadScopes,
  type KlaarinConnectionDetails,
} from "@/features/klaarin/connection-model";
import type { ManagementOverviewQuery, ManagementOverviewResponse, OverviewDiagnostic } from "@/features/overview/dashboard-model";
import type { KlaarinTeamRecord } from "@/features/klaarin/workload-model";
import { MONTHLY_WORKLOAD_TARGET_PCT, toJakartaUtcRange } from "@/lib/calculations/klaarin-workload";
import { resolveWorkloadPeriodBounds, type DashboardCalcSnapshot, type DashboardCalcTask, type DashboardCalcTimeEntry } from "@/lib/calculations/klaarin-workload-dashboard";
import { computeManagementOverview, type OverviewProjectInput } from "@/lib/calculations/management-overview";
import { getKlaarinConfiguration } from "./connection";
import { KlaarinFailure } from "./oauth";
import { classifyPostgrestStorageError } from "./storage-diagnostics";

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

  if (projectsRes.error) {
    const classified = classifyPostgrestStorageError(projectsRes.error, "projects", "projects");
    throw new KlaarinFailure(classified.code);
  }

  const diagnostics: OverviewDiagnostic[] = [];
  let partialData = false;

  const taskQueries: [string, { error?: { code?: string | null; message?: string | null } | null }][] = [
    ["klaarin_task_project_links", linksRes],
    ["klaarin_task_directory", tasksRes],
    ["klaarin_task_sync_runs", taskRunRes],
  ];
  const taskFailure = taskQueries.find(([, res]) => Boolean(res.error));
  const taskStorageAvailable = !taskFailure;
  if (taskFailure) {
    partialData = true;
    const classified = classifyPostgrestStorageError(taskFailure[1].error, "tasks", taskFailure[0]);
    diagnostics.push({
      category: classified.category === "storage_error" ? "source_unavailable" : classified.category,
      severity: "error",
      title:
        classified.category === "migration_missing"
          ? "Phase 3 task directory migration pending"
          : classified.category === "permission_denied"
            ? "Database permission denied on task directory"
            : "Task directory query failed",
      detail:
        classified.category === "migration_missing"
          ? "Task mapping and directory tables require migration 20261210111915_klaarin_task_directory.sql. Existing FynFlow projects remain visible."
          : "Could not load synchronized Klaarin project mappings or tasks; showing workspace projects with partial status.",
      actionHref: "/integration",
      actionLabel: "Open Integration Center",
    });
  }

  const workloadQueries: [string, { error?: { code?: string | null; message?: string | null } | null }][] = [
    ["klaarin_teams", teamsRes],
    ["klaarin_team_members", membersRes],
    ["klaarin_team_memberships", membershipsRes],
    ["klaarin_time_entries", entriesRes],
    ["klaarin_workload_snapshots", snapshotsRes],
    ["klaarin_calendar_holidays", holidaysRes],
    ["klaarin_workload_sync_runs", workloadRunsRes],
  ];
  const workloadFailure = workloadQueries.find(([, res]) => Boolean(res.error));
  const workloadStorageAvailable = !workloadFailure;
  if (workloadFailure) {
    partialData = true;
    const classified = classifyPostgrestStorageError(workloadFailure[1].error, "workload", workloadFailure[0]);
    diagnostics.push({
      category: classified.category === "storage_error" ? "source_unavailable" : classified.category,
      severity: "error",
      title:
        classified.category === "migration_missing"
          ? "Phase 4A database migration missing"
          : classified.category === "permission_denied"
            ? "Database permission denied on workload tables"
            : "Team workload storage query failed",
      detail:
        classified.category === "migration_missing"
          ? "Tables for team directory, time logs, and workload metrics require applying migration 20261210155909_klaarin_team_workload_data.sql on FynFlow-Live. Project Health continues loading available projects and tasks."
          : classified.category === "permission_denied"
            ? "Database role lacks required read grants on Phase 4A workload tables. Project Health continues loading available projects and tasks."
            : "Could not read Phase 4A workload records. Retry or inspect Supabase logs.",
      actionHref: "/workload",
      actionLabel: "Check Team Workload",
    });
  }

  if (scheduledRunRes.error) {
    const classified = classifyPostgrestStorageError(scheduledRunRes.error, "schedule", "klaarin_scheduled_sync_runs");
    if (classified.category === "migration_missing") {
      diagnostics.push({
        category: "migration_missing",
        severity: "info",
        title: "Phase 5 automatic sync migration pending",
        detail: "Scheduled job history requires migration 20261210161956_klaarin_scheduled_sync.sql on FynFlow-Live.",
      });
    }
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
  const rawLinks = taskStorageAvailable ? (linksRes.data ?? []) : [];
  const projectLinks = rawLinks.map((l) => ({
    ...l,
    localName: projectById.get(l.project_id)?.name,
    localCode: projectById.get(l.project_id)?.code,
  }));

  const conn = connectionRes.data as {
    expires_at: string | null;
    checks?: { error?: string | null }[];
    last_success?: KlaarinConnectionDetails | null;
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

  if (!conn?.last_success) {
    diagnostics.push({
      category: "sync_required",
      severity: "warning",
      title: "Klaarin authorization required",
      detail: "Connect Klaarin MCP in Integration Center to synchronize projects, tasks, teams, and actual working hours.",
      actionHref: "/integration",
      actionLabel: "Connect Klaarin",
    });
  } else {
    const missingScopes = missingKlaarinWorkloadScopes(conn.last_success);
    if (!conn.last_success.taskAccess || missingScopes.length > 0) {
      diagnostics.push({
        category: "missing_oauth_scopes",
        severity: "warning",
        title: "Required Klaarin permissions missing",
        detail: [
          !conn.last_success.taskAccess ? "Task read access (tasks:read with workspace admin role) is missing." : "",
          missingScopes.length > 0 ? `Missing Phase 4A workload scopes: ${missingScopes.join(", ")}.` : "",
        ].filter(Boolean).join(" "),
        actionHref: "/integration",
        actionLabel: "Upgrade Permissions",
      });
    }
  }

  if (taskStorageAvailable && rawLinks.length === 0) {
    diagnostics.push({
      category: "no_approved_mappings",
      severity: "info",
      title: "No approved project mappings",
      detail: "Workspace projects currently show Data Unavailable until mapped to Klaarin projects in Integration Center.",
      actionHref: "/integration",
      actionLabel: "Manage Mappings",
    });
  }

  const safeTeams = (workloadStorageAvailable ? teamsRes.data ?? [] : []) as KlaarinTeamRecord[];
  const safeMembers = workloadStorageAvailable ? (membersRes.data ?? []) : [];
  const safeMemberships = workloadStorageAvailable ? (membershipsRes.data ?? []) : [];
  const safeEntries = (workloadStorageAvailable ? (entriesRes.data ?? []) : []) as DashboardCalcTimeEntry[];
  const safeSnapshots = (workloadStorageAvailable ? (snapshotsRes.data ?? []) : []) as DashboardCalcSnapshot[];
  const safeHolidays = workloadStorageAvailable ? (holidaysRes.data ?? []) : [];
  const safeTasks = (taskStorageAvailable ? (tasksRes.data ?? []) : []) as DashboardCalcTask[];
  const lastTaskSyncAt = taskStorageAvailable ? (taskRunRes.data?.finished_at ?? null) : null;

  if (workloadStorageAvailable) {
    if (safeTeams.length === 0) {
      diagnostics.push({
        category: "sync_required",
        severity: "info",
        title: "Synchronization required",
        detail: "No synchronized team directory or time logs found yet. Run manual synchronization or enable the daily schedule in Integration Center.",
        actionHref: "/integration",
        actionLabel: "Sync in Integration Center",
      });
    } else if (!safeTeams.some((t) => t.is_selected)) {
      diagnostics.push({
        category: "no_team_selected",
        severity: "info",
        title: "No default team selected",
        detail: "All synced teams are currently aggregated because no default IT team has been selected in Integration Center.",
        actionHref: "/integration",
        actionLabel: "Select Teams",
      });
    }
  }

  if (taskStorageAvailable && rawLinks.length > 0 && lastTaskSyncAt === null) {
    diagnostics.push({
      category: "sync_required",
      severity: "info",
      title: "Task synchronization required",
      detail: `${rawLinks.length} project mapping(s) approved, waiting for initial task directory sync.`,
      actionHref: "/integration",
      actionLabel: "Sync Tasks",
    });
  }

  const wlRuns = workloadStorageAvailable ? (workloadRunsRes.data ?? []) : [];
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
      teams: safeTeams,
      members: safeMembers,
      memberships: safeMemberships,
      timeEntries: safeEntries,
      snapshots: safeSnapshots,
      holidays: safeHolidays,
      tasks: safeTasks,
      projectLinks,
      freshness: {
        lastTeamSyncAt: lastWorkloadRunAt("teams"),
        lastTimeSyncAt: lastWorkloadRunAt("time_logs"),
        lastWorkloadSyncAt: lastWorkloadRunAt("workload"),
        lastCalendarSyncAt: lastWorkloadRunAt("calendar"),
      },
    },
    projects,
    lastTaskSyncAt,
    latestScheduledSyncStatus: latestSchedStatus,
    requiresReauthorization,
    upcomingDays: query.upcomingDays,
    reviewStaleDays: query.reviewStaleDays,
    projectDetailId: query.projectDetailId ?? null,
    assigneeIdFilter: query.assigneeId ?? null,
    workloadStorageAvailable,
    partialData,
    diagnostics,
  });
}
