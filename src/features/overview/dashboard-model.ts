import { z } from "zod";
import { workloadViewModeSchema, type DailyWorkloadTrendPoint, type WorkloadDashboardSummary, type WorkloadMemberRow, type WorkloadViewMode } from "@/features/klaarin/workload-dashboard-model";

export const managementOverviewQuerySchema = z.object({
  mode: workloadViewModeSchema.default("monthly"),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  cutoff: z.string().date().optional(),
  week: z.coerce.number().int().min(1).max(4).optional(),
  teamId: z.coerce.number().int().positive().optional(),
  project: z.string().min(1).max(200).optional(), // "all" | "local:<id>" | "ext:<id>"
  assigneeId: z.string().min(1).max(200).optional(),
  upcomingDays: z.coerce.number().int().min(0).max(30).default(7),
  reviewStaleDays: z.coerce.number().int().min(1).max(60).default(3),
  projectDetailId: z.string().min(1).max(200).optional(),
}).refine(
  (q) => !q.from || !q.to || q.from <= q.to,
  "End date must be on or after start date.",
);

export type ManagementOverviewQuery = z.infer<typeof managementOverviewQuerySchema>;

export type ProjectHealthStatus =
  | "On Track"
  | "Needs Attention"
  | "At Risk"
  | "Completed"
  | "On Hold"
  | "Data Unavailable";

export type OverdueSeverity = "Recently overdue" | "Overdue" | "Critically overdue";

export interface ManagementTaskAlertItem {
  externalTaskId: number;
  externalProjectId: number;
  projectId: string | null;
  projectName: string;
  title: string;
  assigneeId: string | null;
  assigneeName: string | null;
  status: string;
  archived: boolean;
  deadline: string | null;
  updatedAt: string;
  estimatedHours: number | null;
  url: string | null;
  overdueDays?: number;
  overdueSeverity?: OverdueSeverity;
  remainingDays?: number;
  daysSinceLastUpdate?: number;
}

export interface ProjectHealthRow {
  projectKey: string;
  projectId: string | null;
  externalProjectId: number | null;
  projectCode: string;
  projectName: string;
  externalProjectName: string | null;
  isMapped: boolean;
  nativeProjectStatus: string;
  projectDeadline: string | null;
  health: ProjectHealthStatus;
  healthReasons: string[];
  eligibleTotalTasks: number;
  completedTasks: number;
  activeTasks: number;
  blockedTasks: number;
  reviewTasks: number;
  excludedTasks: number;
  taskCompletionPct: number | null;
  overdueTasks: number;
  criticalOverdueTasks: number;
  upcomingDeadlines: number;
  staleReviewTasks: number;
  missingDeadlines: number;
  actualHours: number | null;
  estimatedHours: number | null;
  klaarinUrl: string | null;
  lastTaskSyncAt: string | null;
}

export interface ProjectWorkingHoursRow {
  projectKey: string;
  projectId: string | null;
  externalProjectId: number | null;
  projectCode: string;
  projectName: string;
  isMapped: boolean;
  actualHours: number | null;
  shareOfTeamHoursPct: number | null;
  estimatedHours: number | null;
  contributingMemberCount: number;
  entryCount: number;
  dataComplete: boolean;
}

export interface AttentionItem {
  id: string;
  severity: "high" | "medium" | "low";
  category: "overdue" | "deadline" | "bottleneck" | "workload" | "freshness" | "auth" | "sync";
  entityType: "project" | "member" | "integration";
  entityName: string;
  reason: string;
  metricLabel: string;
  periodLabel: string;
  recommendedFollowUp: string;
  href: string;
}

export interface ProjectDetailDrilldown {
  project: ProjectHealthRow;
  statusDistribution: { status: string; count: number }[];
  overdueTasks: ManagementTaskAlertItem[];
  upcomingTasks: ManagementTaskAlertItem[];
  reviewBottlenecks: ManagementTaskAlertItem[];
  recentActivity: ManagementTaskAlertItem[];
  memberContributions: {
    externalUserId: string;
    displayName: string;
    actualHours: number;
    taskCount: number;
  }[];
  hasAuthoritativeTransitionHistory: boolean;
}

export interface ManagementOverviewKpis {
  activeProjectsCount: number;
  attentionProjectsCount: number;
  atRiskProjectsCount: number;
  onTrackProjectsCount: number;
  totalEligibleTasks: number | null;
  completedTasks: number | null;
  overallTaskCompletionPct: number | null;
  overdueTasksCount: number | null;
  upcomingDeadlinesCount: number | null;
  staleReviewTasksCount: number | null;
  actualLoggedHours: number | null;
  teamEffectiveCapacityHours: number | null;
  teamActualUtilizationPct: number | null;
  monthlyTargetPct: number;
  membersTargetAchievedCount: number;
  membersOnTrackCount: number;
  membersBehindPaceCount: number;
}

export type OverviewDiagnosticCategory =
  | "migration_missing"
  | "permission_denied"
  | "missing_oauth_scopes"
  | "no_approved_mappings"
  | "no_team_selected"
  | "sync_required"
  | "source_unavailable";

export interface OverviewDiagnostic {
  category: OverviewDiagnosticCategory;
  severity: "error" | "warning" | "info";
  title: string;
  detail: string;
  actionHref?: string;
  actionLabel?: string;
}

export interface ManagementOverviewResponse {
  period: {
    mode: WorkloadViewMode;
    from: string;
    to: string;
    monthFrom: string;
    monthTo: string;
    cutoffDate: string | null;
    weekBucket: number | null;
    label: string;
  };
  filters: {
    teamId: number | null;
    project: string;
    assigneeId: string | null;
    upcomingDays: number;
    reviewStaleDays: number;
  };
  freshness: {
    klaarinConnected: boolean;
    requiresReauthorization: boolean;
    latestSyncStatus: "succeeded" | "partial" | "failed" | "skipped" | "running" | "none";
    lastTaskSyncAt: string | null;
    lastTeamSyncAt: string | null;
    lastTimeSyncAt: string | null;
    lastWorkloadSyncAt: string | null;
    overallState: "complete" | "partial" | "stale" | "missing" | "failed" | "reauth_required";
    hasHistoricalProjectSnapshots: false;
    historicalLimitationNote: string;
    reviewBottleneckLimitationNote: string;
    coverageNotes: string[];
  };
  kpis: ManagementOverviewKpis;
  projects: ProjectHealthRow[];
  attentionItems: AttentionItem[];
  overdueTasks: ManagementTaskAlertItem[];
  upcomingDeadlines: ManagementTaskAlertItem[];
  reviewBottlenecks: ManagementTaskAlertItem[];
  projectHours: ProjectWorkingHoursRow[];
  workloadSummary: WorkloadDashboardSummary;
  workloadMembers: WorkloadMemberRow[];
  dailyTrend: DailyWorkloadTrendPoint[];
  options: {
    teams: { id: number; name: string; isSelected: boolean }[];
    projects: { key: string; label: string; isMapped: boolean }[];
    assignees: { id: string; name: string }[];
  };
  partialData?: boolean;
  diagnostics?: OverviewDiagnostic[];
  projectDetail?: ProjectDetailDrilldown | null;
}

export function projectHealthVariant(
  health: ProjectHealthStatus,
): "success" | "warning" | "error" | "info" | "neutral" {
  switch (health) {
    case "On Track":
      return "success";
    case "Needs Attention":
      return "warning";
    case "At Risk":
      return "error";
    case "Completed":
      return "info";
    case "On Hold":
    case "Data Unavailable":
    default:
      return "neutral";
  }
}
