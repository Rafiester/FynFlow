import type {
  AttentionItem, ManagementOverviewResponse, ManagementTaskAlertItem,
  OverdueSeverity, OverviewDiagnostic, ProjectDetailDrilldown, ProjectHealthRow, ProjectHealthStatus,
  ProjectWorkingHoursRow,
} from "@/features/overview/dashboard-model";
import {
  allocateTimeEntrySecondsByJakartaDay, extractSyncedTaskHours, getJakartaDateString,
} from "./klaarin-workload";
import {
  computeKlaarinWorkloadDashboard, type DashboardCalcInput,
  type DashboardCalcTask, type DashboardCalcTimeEntry,
} from "./klaarin-workload-dashboard";

export const COMPLETED_TASK_STATUSES = new Set(["completed", "done", "live", "closed"]);
export const EXCLUDED_TASK_STATUSES = new Set(["cancelled", "canceled", "deleted", "duplicate", "wontfix"]);
export const BLOCKED_TASK_STATUSES = new Set(["blocked", "on_hold", "paused"]);
export const REVIEW_TASK_STATUSES = new Set(["internal_review", "client_review", "in_review", "review"]);

export interface OverviewProjectInput {
  id: string;
  code: string;
  name: string;
  status: string;
  is_archived: boolean;
  sync_start_date: string | null;
  last_updated_at: string;
}

export interface OverviewCalculationInput {
  workloadInput: DashboardCalcInput;
  projects: OverviewProjectInput[];
  lastTaskSyncAt: string | null;
  latestScheduledSyncStatus: "succeeded" | "partial" | "failed" | "skipped" | "running" | "none";
  requiresReauthorization: boolean;
  upcomingDays: number;
  reviewStaleDays: number;
  projectDetailId?: string | null;
  assigneeIdFilter?: string | null;
  referenceTodayWib?: string;
  workloadStorageAvailable?: boolean;
  partialData?: boolean;
  diagnostics?: OverviewDiagnostic[];
}

function diffCalendarDays(laterDate: string, earlierDate: string): number {
  const a = Date.parse(`${laterDate}T00:00:00Z`);
  const b = Date.parse(`${earlierDate}T00:00:00Z`);
  return Math.round((a - b) / 86_400_000);
}

function classifyOverdueSeverity(overdueDays: number): OverdueSeverity {
  if (overdueDays >= 8) return "Critically overdue";
  if (overdueDays >= 3) return "Overdue";
  return "Recently overdue";
}

function normalizeStatusKey(status: unknown): string {
  return String(status ?? "unknown").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function toSafeKlaarinTaskUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    if (["https://klaarin.com", "https://app.klaarin.com"].includes(url.origin) && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    // Ignore malformed external URL.
  }
  return null;
}

export function determineProjectHealth(params: {
  nativeStatus: string;
  isArchived: boolean;
  isMapped: boolean;
  projectDeadline: string | null;
  todayWib: string;
  eligibleTotalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  criticalOverdueTasks: number;
  blockedTasks: number;
  staleReviewTasks: number;
  upcomingDeadlines: number;
  hasFreshTaskSync: boolean;
  lastTaskSyncAt: string | null;
}): { health: ProjectHealthStatus; reasons: string[] } {
  const statusNorm = normalizeStatusKey(params.nativeStatus);

  if (statusNorm === "completed" || statusNorm === "done" || params.isArchived) {
    return {
      health: "Completed",
      reasons: [params.isArchived ? "Project is archived." : "Project status is Completed."],
    };
  }
  if (statusNorm === "on_hold" || statusNorm === "paused") {
    return {
      health: "On Hold",
      reasons: ["Project status is explicitly On Hold."],
    };
  }
  if (params.eligibleTotalTasks === 0 && (!params.isMapped || params.lastTaskSyncAt === null)) {
    return {
      health: "Data Unavailable",
      reasons: [
        !params.isMapped
          ? "Project does not have an approved Klaarin task mapping yet."
          : "No synchronized tasks retrieved yet for this project.",
      ],
    };
  }
  if (params.eligibleTotalTasks > 0 && params.completedTasks === params.eligibleTotalTasks && params.overdueTasks === 0 && params.blockedTasks === 0) {
    return {
      health: "Completed",
      reasons: [`All ${params.completedTasks} eligible synchronized tasks are completed with zero overdue work.`],
    };
  }

  const atRiskReasons: string[] = [];
  if (params.criticalOverdueTasks > 0) {
    atRiskReasons.push(`${params.criticalOverdueTasks} critically overdue unfinished task(s) (≥8 days past deadline).`);
  }
  if (params.overdueTasks >= 3) {
    atRiskReasons.push(`${params.overdueTasks} unfinished overdue task(s) detected.`);
  }
  if (params.blockedTasks >= 2) {
    atRiskReasons.push(`${params.blockedTasks} task(s) explicitly marked blocked.`);
  }
  if (params.projectDeadline && params.projectDeadline < params.todayWib && params.completedTasks < params.eligibleTotalTasks) {
    atRiskReasons.push(`Project deadline (${params.projectDeadline}) has passed with unfinished tasks remaining.`);
  }
  if (atRiskReasons.length > 0) {
    return { health: "At Risk", reasons: atRiskReasons };
  }

  const attentionReasons: string[] = [];
  if (params.overdueTasks > 0) {
    attentionReasons.push(`${params.overdueTasks} overdue unfinished task(s).`);
  }
  if (params.blockedTasks === 1) {
    attentionReasons.push("1 task explicitly marked blocked.");
  }
  if (params.staleReviewTasks > 0) {
    attentionReasons.push(`${params.staleReviewTasks} review/blocked task(s) unchanged within review threshold.`);
  }
  if (params.upcomingDeadlines > 0) {
    attentionReasons.push(`${params.upcomingDeadlines} unfinished task(s) due soon.`);
  }
  if (params.isMapped && !params.hasFreshTaskSync) {
    attentionReasons.push("Mapped project task synchronization is missing or stale (>26h).");
  }
  if (attentionReasons.length > 0) {
    return { health: "Needs Attention", reasons: attentionReasons };
  }

  return {
    health: "On Track",
    reasons: [
      `${params.eligibleTotalTasks} eligible task(s) verified current with zero overdue or blocked bottlenecks.`,
    ],
  };
}

export function computeManagementOverview(input: OverviewCalculationInput): ManagementOverviewResponse {
  const todayWib = input.referenceTodayWib ?? getJakartaDateString();
  const workloadDashboard = computeKlaarinWorkloadDashboard(input.workloadInput);
  const { period, freshness: wlFreshness, targetConfig, summary: wlSummary, members: wlMembers, dailyTrend } = workloadDashboard;

  const workingHoursPerDay = targetConfig.workingHoursPerDay ?? 0;
  const memberNameMap = new Map(input.workloadInput.members.map((m) => [m.external_user_id, m.display_name ?? m.external_user_id]));
  const linkByLocalId = new Map(input.workloadInput.projectLinks.map((l) => [l.project_id, l]));
  const linkByExternalId = new Map(input.workloadInput.projectLinks.map((l) => [l.external_project_id, l]));
  const localProjectById = new Map(input.projects.map((p) => [p.id, p]));

  const nowMs = input.workloadInput.freshness.referenceNowMs ?? Date.now();
  const taskSyncAgeHours = input.lastTaskSyncAt ? (nowMs - Date.parse(input.lastTaskSyncAt)) / 3_600_000 : null;
  const hasFreshTaskSync = taskSyncAgeHours !== null && taskSyncAgeHours <= 26;
  const hasTimeSync = input.workloadInput.freshness.lastTimeSyncAt !== null;

  // Deduplicate tasks by external_task_id and apply optional project/assignee filters cleanly.
  const dedupTasks = new Map<number, DashboardCalcTask>();
  for (const task of input.workloadInput.tasks) {
    if (!dedupTasks.has(task.external_task_id)) dedupTasks.set(task.external_task_id, task);
  }

  const projectFilterRaw = input.workloadInput.projectFilter;
  const matchesProjectFilter = (projectId: string | null, externalProjectId: number | null) => {
    if (!projectFilterRaw || projectFilterRaw === "all") return true;
    if (projectFilterRaw.startsWith("local:")) return projectId === projectFilterRaw.slice(6);
    if (projectFilterRaw.startsWith("ext:")) return externalProjectId === Number(projectFilterRaw.slice(4));
    return true;
  };

  // Deduplicate finalized time entries across team memberships & calculate actual hours by project key.
  const dedupEntries = new Map<number, DashboardCalcTimeEntry>();
  for (const entry of input.workloadInput.timeEntries) {
    if (!dedupEntries.has(entry.external_entry_id)) dedupEntries.set(entry.external_entry_id, entry);
  }

  const selectedMemberSet = new Set(wlMembers.map((m) => m.externalUserId));
  const hoursByProjectKey = new Map<string, {
    projectId: string | null;
    externalProjectId: number | null;
    actualSeconds: number;
    contributingMembers: Set<string>;
    entryIds: Set<number>;
    byMember: Map<string, number>;
    byTask: Map<number, number>;
  }>();
  let teamTotalPeriodSeconds = 0;

  for (const entry of dedupEntries.values()) {
    if (selectedMemberSet.size > 0 && !selectedMemberSet.has(entry.external_user_id)) continue;
    if (input.assigneeIdFilter && entry.external_user_id !== input.assigneeIdFilter) continue;
    if (entry.is_running || entry.duration_seconds === null) continue;

    const perDay = allocateTimeEntrySecondsByJakartaDay(
      {
        startAt: entry.start_at,
        endAt: entry.end_at,
        durationSeconds: entry.duration_seconds,
        isRunning: entry.is_running,
      },
      period.from,
      period.to,
    );
    let secsInPeriod = 0;
    for (const secs of perDay.values()) secsInPeriod += secs;
    if (secsInPeriod <= 0) continue;

    const linked = entry.external_project_id !== null ? linkByExternalId.get(entry.external_project_id) : undefined;
    const resolvedLocalId = entry.project_id ?? linked?.project_id ?? null;
    const resolvedExtId = entry.external_project_id ?? linked?.external_project_id ?? null;
    if (!matchesProjectFilter(resolvedLocalId, resolvedExtId)) continue;

    teamTotalPeriodSeconds += secsInPeriod;
    const key = resolvedLocalId ? `local:${resolvedLocalId}` : resolvedExtId !== null ? `ext:${resolvedExtId}` : "unassigned";
    const bucket = hoursByProjectKey.get(key) ?? {
      projectId: resolvedLocalId,
      externalProjectId: resolvedExtId,
      actualSeconds: 0,
      contributingMembers: new Set<string>(),
      entryIds: new Set<number>(),
      byMember: new Map<string, number>(),
      byTask: new Map<number, number>(),
    };
    bucket.actualSeconds += secsInPeriod;
    bucket.contributingMembers.add(entry.external_user_id);
    bucket.entryIds.add(entry.external_entry_id);
    bucket.byMember.set(entry.external_user_id, (bucket.byMember.get(entry.external_user_id) ?? 0) + secsInPeriod);
    bucket.byTask.set(entry.external_task_id, (bucket.byTask.get(entry.external_task_id) ?? 0) + secsInPeriod);
    hoursByProjectKey.set(key, bucket);
  }

  // Group non-private tasks by project key.
  const tasksByProjectKey = new Map<string, DashboardCalcTask[]>();
  for (const task of dedupTasks.values()) {
    if (!task.payload) continue;
    if (!matchesProjectFilter(task.project_id, task.external_project_id)) continue;
    const assignee = task.payload.assignee as { id?: unknown } | null | undefined;
    const assigneeId = typeof assignee?.id === "string" ? assignee.id : null;
    if (input.assigneeIdFilter && assigneeId !== input.assigneeIdFilter) continue;

    const key = task.project_id ? `local:${task.project_id}` : `ext:${task.external_project_id}`;
    const list = tasksByProjectKey.get(key) ?? [];
    list.push(task);
    tasksByProjectKey.set(key, list);
  }

  // Assemble unified project health list across FynFlow active/mapped projects (+ unmapped external logged projects separately).
  const allProjectKeys = new Set<string>();
  for (const p of input.projects) {
    if (!p.is_archived && matchesProjectFilter(p.id, linkByLocalId.get(p.id)?.external_project_id ?? null)) {
      allProjectKeys.add(`local:${p.id}`);
    }
  }
  for (const k of hoursByProjectKey.keys()) allProjectKeys.add(k);
  for (const k of tasksByProjectKey.keys()) allProjectKeys.add(k);

  const overdueTasks: ManagementTaskAlertItem[] = [];
  const upcomingDeadlines: ManagementTaskAlertItem[] = [];
  const reviewBottlenecks: ManagementTaskAlertItem[] = [];
  const projectRows: ProjectHealthRow[] = [];
  const projectDetailInternals = new Map<string, {
    statusCounts: Map<string, number>;
    overdue: ManagementTaskAlertItem[];
    upcoming: ManagementTaskAlertItem[];
    review: ManagementTaskAlertItem[];
    recent: ManagementTaskAlertItem[];
    memberCounts: Map<string, number>;
  }>();

  for (const projectKey of allProjectKeys) {
    const localId = projectKey.startsWith("local:") ? projectKey.slice(6) : null;
    const localProject = localId ? localProjectById.get(localId) : undefined;
    const link = localId ? linkByLocalId.get(localId) : (projectKey.startsWith("ext:") ? linkByExternalId.get(Number(projectKey.slice(4))) : undefined);
    const extId = link?.external_project_id ?? (projectKey.startsWith("ext:") ? Number(projectKey.slice(4)) : null);
    const projectName = localProject?.name ?? link?.external_project_name ?? (extId !== null ? `Unmapped Klaarin Project #${extId}` : "Unlinked Work");
    const projectCode = localProject?.code ?? (extId !== null ? `#${extId}` : "—");
    const isMapped = Boolean(link);
    const projectTasks = tasksByProjectKey.get(projectKey) ?? [];
    const hourStats = hoursByProjectKey.get(projectKey);

    let eligibleTotal = 0;
    let completed = 0;
    let active = 0;
    let blocked = 0;
    let review = 0;
    let excluded = 0;
    let overdueCount = 0;
    let criticalOverdueCount = 0;
    let upcomingCount = 0;
    let staleReviewCount = 0;
    let missingDeadlines = 0;
    let estHoursSum = 0;
    let hasEst = false;

    const statusCounts = new Map<string, number>();
    const pOverdue: ManagementTaskAlertItem[] = [];
    const pUpcoming: ManagementTaskAlertItem[] = [];
    const pReview: ManagementTaskAlertItem[] = [];
    const pRecent: ManagementTaskAlertItem[] = [];
    const memberCounts = new Map<string, number>();

    for (const t of projectTasks) {
      const p = t.payload!;
      const rawStatus = String(p.status ?? "unknown");
      const statusNorm = normalizeStatusKey(rawStatus);
      statusCounts.set(rawStatus, (statusCounts.get(rawStatus) ?? 0) + 1);

      const assignee = p.assignee as { id?: unknown; displayName?: unknown } | null | undefined;
      const assigneeId = typeof assignee?.id === "string" ? assignee.id : null;
      const assigneeName = (assigneeId ? memberNameMap.get(assigneeId) : null) ??
        (typeof assignee?.displayName === "string" ? assignee.displayName : null);
      if (assigneeId) memberCounts.set(assigneeId, (memberCounts.get(assigneeId) ?? 0) + 1);

      if (EXCLUDED_TASK_STATUSES.has(statusNorm)) {
        excluded += 1;
        continue;
      }

      eligibleTotal += 1;
      const isCompleted = COMPLETED_TASK_STATUSES.has(statusNorm);
      const isBlocked = BLOCKED_TASK_STATUSES.has(statusNorm);
      const isReview = REVIEW_TASK_STATUSES.has(statusNorm);
      if (isCompleted) completed += 1;
      else active += 1;
      if (isBlocked) blocked += 1;
      if (isReview) review += 1;

      const estHrs = extractSyncedTaskHours(p, workingHoursPerDay);
      if (estHrs !== null) {
        estHoursSum += estHrs;
        hasEst = true;
      }

      const deadline = typeof p.deadline === "string" && /^\d{4}-\d{2}-\d{2}/.test(p.deadline)
        ? p.deadline.slice(0, 10)
        : null;
      const updatedAt = typeof p.updatedAt === "string" ? p.updatedAt : "";
      const updatedWib = updatedAt && !Number.isNaN(Date.parse(updatedAt))
        ? getJakartaDateString(new Date(updatedAt))
        : todayWib;
      const daysSinceUpdate = Math.max(0, diffCalendarDays(todayWib, updatedWib));

      const alertItem: ManagementTaskAlertItem = {
        externalTaskId: t.external_task_id,
        externalProjectId: t.external_project_id,
        projectId: t.project_id,
        projectName,
        title: String(p.name ?? `Task #${t.external_task_id}`),
        assigneeId,
        assigneeName,
        status: rawStatus,
        archived: Boolean(p.archived),
        deadline,
        updatedAt,
        estimatedHours: estHrs,
        url: toSafeKlaarinTaskUrl(p.url),
        daysSinceLastUpdate: daysSinceUpdate,
      };
      pRecent.push(alertItem);

      if (!isCompleted) {
        if (!deadline) {
          missingDeadlines += 1;
        } else if (deadline < todayWib) {
          const overdueDays = diffCalendarDays(todayWib, deadline);
          const severity = classifyOverdueSeverity(overdueDays);
          overdueCount += 1;
          if (overdueDays >= 8) criticalOverdueCount += 1;
          const item = { ...alertItem, overdueDays, overdueSeverity: severity };
          overdueTasks.push(item);
          pOverdue.push(item);
        } else {
          const remainingDays = diffCalendarDays(deadline, todayWib);
          if (remainingDays <= input.upcomingDays) {
            upcomingCount += 1;
            const item = { ...alertItem, remainingDays };
            upcomingDeadlines.push(item);
            pUpcoming.push(item);
          }
        }

        if ((isReview || isBlocked) && daysSinceUpdate >= input.reviewStaleDays) {
          staleReviewCount += 1;
          reviewBottlenecks.push(alertItem);
          pReview.push(alertItem);
        }
      }
    }

    const nativeStatus = localProject?.status ?? (isMapped ? "active" : "unmapped");
    const isArchived = localProject?.is_archived ?? false;
    const healthEval = determineProjectHealth({
      nativeStatus,
      isArchived,
      isMapped,
      projectDeadline: null,
      todayWib,
      eligibleTotalTasks: eligibleTotal,
      completedTasks: completed,
      overdueTasks: overdueCount,
      criticalOverdueTasks: criticalOverdueCount,
      blockedTasks: blocked,
      staleReviewTasks: staleReviewCount,
      upcomingDeadlines: upcomingCount,
      hasFreshTaskSync,
      lastTaskSyncAt: input.lastTaskSyncAt,
    });

    const row: ProjectHealthRow = {
      projectKey,
      projectId: localId,
      externalProjectId: extId,
      projectCode,
      projectName,
      externalProjectName: link?.external_project_name ?? null,
      isMapped,
      nativeProjectStatus: nativeStatus,
      projectDeadline: null,
      health: healthEval.health,
      healthReasons: healthEval.reasons,
      eligibleTotalTasks: eligibleTotal,
      completedTasks: completed,
      activeTasks: active,
      blockedTasks: blocked,
      reviewTasks: review,
      excludedTasks: excluded,
      taskCompletionPct: eligibleTotal > 0 ? (completed / eligibleTotal) * 100 : null,
      overdueTasks: overdueCount,
      criticalOverdueTasks: criticalOverdueCount,
      upcomingDeadlines: upcomingCount,
      staleReviewTasks: staleReviewCount,
      missingDeadlines,
      actualHours: hasTimeSync ? ((hourStats?.actualSeconds ?? 0) / 3600) : null,
      estimatedHours: eligibleTotal > 0 && hasEst ? estHoursSum : null,
      klaarinUrl: extId !== null ? `https://klaarin.com/dashboard/tasks?project=${extId}` : null,
      lastTaskSyncAt: isMapped ? input.lastTaskSyncAt : null,
    };

    projectRows.push(row);
    projectDetailInternals.set(projectKey, {
      statusCounts,
      overdue: pOverdue.sort((a, b) => (b.overdueDays ?? 0) - (a.overdueDays ?? 0)),
      upcoming: pUpcoming.sort((a, b) => (a.remainingDays ?? 0) - (b.remainingDays ?? 0)),
      review: pReview.sort((a, b) => (b.daysSinceLastUpdate ?? 0) - (a.daysSinceLastUpdate ?? 0)),
      recent: pRecent.sort((a, b) => Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0")).slice(0, 20),
      memberCounts,
    });
  }

  // Sort projects cleanly: At Risk -> Needs Attention -> On Track -> On Hold -> Completed -> Data Unavailable
  const healthOrder: Record<ProjectHealthStatus, number> = {
    "At Risk": 0,
    "Needs Attention": 1,
    "On Track": 2,
    "On Hold": 3,
    "Completed": 4,
    "Data Unavailable": 5,
  };
  projectRows.sort((a, b) => healthOrder[a.health] - healthOrder[b.health] || b.overdueTasks - a.overdueTasks || a.projectName.localeCompare(b.projectName));
  overdueTasks.sort((a, b) => (b.overdueDays ?? 0) - (a.overdueDays ?? 0));
  upcomingDeadlines.sort((a, b) => (a.remainingDays ?? 0) - (b.remainingDays ?? 0));
  reviewBottlenecks.sort((a, b) => (b.daysSinceLastUpdate ?? 0) - (a.daysSinceLastUpdate ?? 0));

  // Project-level working hours summary (includes unmapped Klaarin projects distinctly!).
  const projectHours: ProjectWorkingHoursRow[] = projectRows
    .filter((p) => (p.actualHours ?? 0) > 0 || (p.estimatedHours ?? 0) > 0 || p.isMapped)
    .map((p) => {
      const stats = hoursByProjectKey.get(p.projectKey);
      const actualH = p.actualHours;
      return {
        projectKey: p.projectKey,
        projectId: p.projectId,
        externalProjectId: p.externalProjectId,
        projectCode: p.projectCode,
        projectName: p.projectName,
        isMapped: p.isMapped,
        actualHours: actualH,
        shareOfTeamHoursPct: actualH !== null && teamTotalPeriodSeconds > 0 ? ((actualH * 3600) / teamTotalPeriodSeconds) * 100 : null,
        estimatedHours: p.estimatedHours,
        contributingMemberCount: stats?.contributingMembers.size ?? 0,
        entryCount: stats?.entryIds.size ?? 0,
        dataComplete: hasTimeSync,
      };
    })
    .sort((a, b) => (b.actualHours ?? -1) - (a.actualHours ?? -1));

  // Build deterministic, deduplicated Management Attention items.
  const attentionItems: AttentionItem[] = [];
  if (input.requiresReauthorization) {
    attentionItems.push({
      id: "auth-reauth",
      severity: "high",
      category: "auth",
      entityType: "integration",
      entityName: "Klaarin OAuth Authorization",
      reason: "Klaarin authorization is expired or requires permission upgrade before scheduled and live syncs can complete.",
      metricLabel: "Reauthorization required",
      periodLabel: period.label,
      recommendedFollowUp: "Review connection permissions in Integration Center and reauthorize read access.",
      href: "/integration",
    });
  }
  if (input.latestScheduledSyncStatus === "failed" || input.latestScheduledSyncStatus === "partial") {
    attentionItems.push({
      id: "sync-latest",
      severity: input.latestScheduledSyncStatus === "failed" ? "high" : "medium",
      category: "sync",
      entityType: "integration",
      entityName: "Klaarin Synchronization Job",
      reason: `Latest orchestration run finished with status "${input.latestScheduledSyncStatus}".`,
      metricLabel: input.latestScheduledSyncStatus,
      periodLabel: period.label,
      recommendedFollowUp: "Inspect failing sync steps and trigger Retry Failed Steps in Integration Center.",
      href: "/integration",
    });
  }
  if (input.workloadStorageAvailable !== false && wlFreshness.staleReason) {
    attentionItems.push({
      id: "freshness-stale",
      severity: "medium",
      category: "freshness",
      entityType: "integration",
      entityName: "Workload & Time Data Freshness",
      reason: wlFreshness.staleReason,
      metricLabel: "Stale / Incomplete",
      periodLabel: period.label,
      recommendedFollowUp: "Run manual synchronization or verify daily 09:00 WIB cron execution.",
      href: "/integration",
    });
  }

  for (const proj of projectRows) {
    if (proj.health === "At Risk" || proj.health === "Needs Attention") {
      attentionItems.push({
        id: `proj-${proj.projectKey}`,
        severity: proj.health === "At Risk" ? "high" : "medium",
        category: proj.overdueTasks > 0 ? "overdue" : proj.staleReviewTasks > 0 ? "bottleneck" : "deadline",
        entityType: "project",
        entityName: proj.projectName,
        reason: proj.healthReasons[0] ?? "Project requires review.",
        metricLabel: proj.overdueTasks > 0 ? `${proj.overdueTasks} overdue` : proj.staleReviewTasks > 0 ? `${proj.staleReviewTasks} stale review` : `${proj.upcomingDeadlines} due soon`,
        periodLabel: period.label,
        recommendedFollowUp: proj.overdueTasks > 0 ? "Inspect overdue tasks and confirm revised delivery dates with PICs." : "Follow up on pending review items or upcoming deadlines.",
        href: "/overview",
      });
    }
  }

  for (const m of wlMembers) {
    if (m.risks.overallocated) {
      attentionItems.push({
        id: `wl-over-${m.externalUserId}`,
        severity: "high",
        category: "workload",
        entityType: "member",
        entityName: m.displayName,
        reason: `Estimated assigned allocation (${m.estimatedAllocationPct?.toFixed(0)}%) exceeds effective capacity.`,
        metricLabel: `${m.estimatedAssignedHours?.toFixed(1)}h / ${m.effectivePeriodCapacityHours?.toFixed(1)}h`,
        periodLabel: period.label,
        recommendedFollowUp: "Review task distribution in Team Workload before assigning additional deliverables.",
        href: "/workload",
      });
    } else if (m.risks.insufficientRemainingCapacity || m.risks.behindTargetPace) {
      attentionItems.push({
        id: `wl-pace-${m.externalUserId}`,
        severity: m.risks.insufficientRemainingCapacity ? "high" : "medium",
        category: "workload",
        entityType: "member",
        entityName: m.displayName,
        reason: m.risks.insufficientRemainingCapacity
          ? `Remaining target hours (${m.remainingHoursToTarget?.toFixed(1)}h) exceed remaining effective monthly capacity (${m.remainingMonthCapacityHours?.toFixed(1)}h).`
          : `Actual month-to-date hours (${m.actualMonthToCutoffHours?.toFixed(1)}h) trail elapsed ${targetConfig.monthlyTargetPct}% pace (${m.expectedHoursThroughElapsed?.toFixed(1)}h).`,
        metricLabel: `MTD ${m.monthToDateUtilizationPct?.toFixed(1) ?? "—"}%`,
        periodLabel: period.label,
        recommendedFollowUp: "Verify time-log completeness and active assignments in Team Workload.",
        href: "/workload",
      });
    }
  }

  const sevOrder = { high: 0, medium: 1, low: 2 };
  attentionItems.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);

  // Overall KPIs without fake zeroes for missing data
  const activeProjects = projectRows.filter((p) => p.health !== "Completed" && p.health !== "On Hold");
  const eligibleTasksSum = projectRows.reduce((acc, p) => acc + p.eligibleTotalTasks, 0);
  const completedTasksSum = projectRows.reduce((acc, p) => acc + p.completedTasks, 0);
  const hasAnyTasks = input.lastTaskSyncAt !== null || eligibleTasksSum > 0;

  const overallFreshnessState: ManagementOverviewResponse["freshness"]["overallState"] =
    input.requiresReauthorization
      ? "reauth_required"
      : input.latestScheduledSyncStatus === "failed"
        ? "failed"
        : input.workloadStorageAvailable === false
          ? (projectRows.length > 0 || hasAnyTasks ? "partial" : "missing")
          : !hasTimeSync && !hasAnyTasks
            ? "missing"
            : wlFreshness.isStale || (input.workloadInput.projectLinks.length > 0 && !hasFreshTaskSync)
              ? "stale"
              : wlSummary.dataUnavailableCount > 0 || input.latestScheduledSyncStatus === "partial"
                ? "partial"
                : "complete";

  const coverageNotes: string[] = [];
  if (input.workloadStorageAvailable === false) {
    coverageNotes.push("Team workload and time-log storage is unavailable (pending Phase 4A migration). Project Health reflects available workspace projects and synchronized tasks.");
  } else if (wlFreshness.coverageNotice) {
    coverageNotes.push(wlFreshness.coverageNotice);
  }
  coverageNotes.push("Project health reflects the latest synchronized task snapshot; historical per-month project health snapshots are unavailable.");
  coverageNotes.push("Review bottlenecks report elapsed days since Klaarin updatedAt (status transition timestamps are not exposed by the task sync schema).");

  // Optional single-project drilldown built on demand
  let projectDetail: ProjectDetailDrilldown | null = null;
  if (input.projectDetailId) {
    const target = projectRows.find((p) => p.projectKey === input.projectDetailId || p.projectId === input.projectDetailId);
    if (target) {
      const detail = projectDetailInternals.get(target.projectKey);
      const hourStats = hoursByProjectKey.get(target.projectKey);
      const contribIds = new Set<string>([
        ...(hourStats?.byMember.keys() ?? []),
        ...(detail?.memberCounts.keys() ?? []),
      ]);
      projectDetail = {
        project: target,
        statusDistribution: [...(detail?.statusCounts.entries() ?? [])]
          .map(([status, count]) => ({ status, count }))
          .sort((a, b) => b.count - a.count),
        overdueTasks: detail?.overdue ?? [],
        upcomingTasks: detail?.upcoming ?? [],
        reviewBottlenecks: detail?.review ?? [],
        recentActivity: detail?.recent ?? [],
        memberContributions: [...contribIds].map((uid) => ({
          externalUserId: uid,
          displayName: memberNameMap.get(uid) ?? uid,
          actualHours: (hourStats?.byMember.get(uid) ?? 0) / 3600,
          taskCount: detail?.memberCounts.get(uid) ?? 0,
        })).sort((a, b) => b.actualHours - a.actualHours || b.taskCount - a.taskCount),
        hasAuthoritativeTransitionHistory: false,
      };
    }
  }

  return {
    period: {
      mode: period.mode,
      from: period.from,
      to: period.to,
      monthFrom: period.monthFrom,
      monthTo: period.monthTo,
      cutoffDate: period.cutoffDate,
      weekBucket: period.weekBucket,
      label: period.label,
    },
    filters: {
      teamId: input.workloadInput.teamIdFilter,
      project: projectFilterRaw,
      assigneeId: input.assigneeIdFilter ?? null,
      upcomingDays: input.upcomingDays,
      reviewStaleDays: input.reviewStaleDays,
    },
    freshness: {
      klaarinConnected: input.workloadInput.klaarinConnected,
      requiresReauthorization: input.requiresReauthorization,
      latestSyncStatus: input.latestScheduledSyncStatus,
      lastTaskSyncAt: input.lastTaskSyncAt,
      lastTeamSyncAt: input.workloadInput.freshness.lastTeamSyncAt,
      lastTimeSyncAt: input.workloadInput.freshness.lastTimeSyncAt,
      lastWorkloadSyncAt: input.workloadInput.freshness.lastWorkloadSyncAt,
      overallState: overallFreshnessState,
      hasHistoricalProjectSnapshots: false,
      historicalLimitationNote: "Historical trend charts cover synchronized daily time entries; past monthly project health snapshots are not reconstructed retrospectively.",
      reviewBottleneckLimitationNote: "Status transition history is unavailable; elapsed review/blocked days measure time since task updatedAt (Last Updated / Stale Activity).",
      coverageNotes,
    },
    kpis: {
      activeProjectsCount: activeProjects.length,
      attentionProjectsCount: projectRows.filter((p) => p.health === "Needs Attention").length,
      atRiskProjectsCount: projectRows.filter((p) => p.health === "At Risk").length,
      onTrackProjectsCount: projectRows.filter((p) => p.health === "On Track").length,
      totalEligibleTasks: hasAnyTasks ? eligibleTasksSum : null,
      completedTasks: hasAnyTasks ? completedTasksSum : null,
      overallTaskCompletionPct: hasAnyTasks && eligibleTasksSum > 0 ? (completedTasksSum / eligibleTasksSum) * 100 : null,
      overdueTasksCount: hasAnyTasks ? overdueTasks.length : null,
      upcomingDeadlinesCount: hasAnyTasks ? upcomingDeadlines.length : null,
      staleReviewTasksCount: hasAnyTasks ? reviewBottlenecks.length : null,
      actualLoggedHours: wlSummary.totalActualPeriodHours,
      teamEffectiveCapacityHours: wlSummary.totalEffectiveCapacityHours,
      teamActualUtilizationPct: wlSummary.teamActualUtilizationPct,
      monthlyTargetPct: targetConfig.monthlyTargetPct,
      membersTargetAchievedCount: wlSummary.targetAchievedCount,
      membersOnTrackCount: wlSummary.onTrackCount,
      membersBehindPaceCount: wlSummary.behindTargetCount,
    },
    projects: projectRows,
    attentionItems: attentionItems.slice(0, 15),
    overdueTasks,
    upcomingDeadlines,
    reviewBottlenecks,
    projectHours,
    workloadSummary: wlSummary,
    workloadMembers: wlMembers,
    dailyTrend,
    options: {
      teams: workloadDashboard.options.teams.map(({ id, name, isSelected }) => ({ id, name, isSelected })),
      projects: projectRows.map((p) => ({ key: p.projectKey, label: p.projectName, isMapped: p.isMapped })),
      assignees: workloadDashboard.options.members,
    },
    partialData: Boolean(input.partialData || input.workloadStorageAvailable === false),
    diagnostics: input.diagnostics ?? [],
    projectDetail,
  };
}
