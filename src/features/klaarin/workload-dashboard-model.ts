import { z } from "zod";

export const workloadViewModeSchema = z.enum(["daily", "weekly", "monthly", "custom"]);
export type WorkloadViewMode = z.infer<typeof workloadViewModeSchema>;

export const workloadDashboardQuerySchema = z.object({
  mode: workloadViewModeSchema.default("monthly"),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  cutoff: z.string().date().optional(),
  week: z.coerce.number().int().min(1).max(4).optional(),
  teamId: z.coerce.number().int().positive().optional(),
  memberId: z.string().min(1).max(200).optional(),
  project: z.string().min(1).max(200).optional(), // "all" | "ext:<id>" | "local:<id>"
}).refine(
  (q) => !q.from || !q.to || q.from <= q.to,
  "End date must be on or after start date.",
);

export type WorkloadDashboardQuery = z.infer<typeof workloadDashboardQuerySchema>;

export type MemberProgressClassification =
  | "Target Achieved"
  | "On Track"
  | "Behind Target Pace"
  | "No Logged Activity"
  | "Data Unavailable"
  | "Unavailable";

export interface MemberRiskIndicators {
  underallocated: boolean;
  overallocated: boolean;
  highActualUtilization: boolean;
  missingEstimates: boolean;
  missingTimeLogs: boolean;
  behindTargetPace: boolean;
  insufficientRemainingCapacity: boolean;
}

export interface NativeMemberWorkloadSummary {
  taskCount: number;
  todoHours: number;
  inProgressHours: number;
  internalReviewHours: number;
  clientReviewHours: number;
  completedHours: number;
  activeHours: number;
  remainingHours: number;
  totalCapacityHours: number;
  utilizationPercentage: number;
  unavailableReason: "leave" | "holiday" | null;
  timeDataAvailable: boolean;
  retrievedAt: string;
}

export interface WorkloadMemberRow {
  externalUserId: string;
  displayName: string;
  workspaceRole: string | null;
  teamIds: number[];
  teamNames: string[];
  assignedTaskCount: number;
  completedTaskCount: number;
  estimatedAssignedHours: number | null;
  unestimatedTaskCount: number;
  actualPeriodHours: number | null;
  actualMonthHours: number | null;
  actualMonthToCutoffHours: number | null;
  runningTimerCount: number;
  effectivePeriodCapacityHours: number | null;
  fullMonthCapacityHours: number | null;
  elapsedMonthCapacityHours: number | null;
  remainingMonthCapacityHours: number | null;
  unavailableCapacityHours: number | null;
  capacitySource: "klaarin_native" | "klaarin_calendar" | "unavailable";
  unavailableReason: "leave" | "holiday" | "zero_capacity" | null;
  actualPeriodUtilizationPct: number | null;
  estimatedAllocationPct: number | null;
  fullMonthUtilizationPct: number | null;
  monthToDateUtilizationPct: number | null;
  fullMonthTargetHours: number | null;
  expectedHoursThroughElapsed: number | null;
  remainingHoursToTarget: number | null;
  targetAttainmentPct: number | null;
  progressStatus: MemberProgressClassification;
  risks: MemberRiskIndicators;
  nativeWorkload: NativeMemberWorkloadSummary | null;
  lastSyncedAt: string;
}

export interface DailyWorkloadTrendPoint {
  date: string;
  label: string;
  actualHours: number | null;
  runningTimerCount: number;
  capacityHours: number | null;
  targetPaceHours: number | null;
  isHoliday: boolean;
  isWeekend: boolean;
}

export interface ProjectDistributionSlice {
  projectKey: string;
  externalProjectId: number | null;
  projectId: string | null;
  projectCode: string;
  projectName: string;
  isMapped: boolean;
  actualHours: number;
  estimatedHours: number | null;
  taskCount: number;
  entryCount: number;
}

export interface DrilldownTaskBreakdown {
  externalTaskId: number;
  externalProjectId: number;
  projectName: string;
  name: string;
  status: string;
  archived: boolean;
  url: string | null;
  startDate: string | null;
  deadline: string | null;
  estimatedHours: number | null;
  actualHoursInPeriod: number | null;
  isPrivate: boolean;
}

export interface MemberWorkloadDrilldown {
  member: WorkloadMemberRow;
  dailyHours: {
    date: string;
    actualHours: number | null;
    runningTimerCount: number;
    capacityHours: number | null;
    isHoliday: boolean;
    isWeekend: boolean;
  }[];
  projectBreakdown: ProjectDistributionSlice[];
  tasks: DrilldownTaskBreakdown[];
  privateTaskCount: number;
}

export interface WorkloadDashboardSummary {
  totalMembers: number;
  eligibleMembersCount: number;
  totalEffectiveCapacityHours: number | null;
  totalFullMonthCapacityHours: number | null;
  totalElapsedCapacityHours: number | null;
  totalActualPeriodHours: number | null;
  totalActualMonthHours: number | null;
  totalEstimatedAssignedHours: number | null;
  teamActualUtilizationPct: number | null;
  teamMonthUtilizationPct: number | null;
  teamMonthToDateUtilizationPct: number | null;
  targetAchievedCount: number;
  onTrackCount: number;
  behindTargetCount: number;
  noLoggedActivityCount: number;
  dataUnavailableCount: number;
  unavailableCount: number;
  missingTimeLogCount: number;
  unestimatedTaskCount: number;
  runningTimerCount: number;
  dataCoveragePct: number;
}

export interface WorkloadDashboardResponse {
  period: {
    mode: WorkloadViewMode;
    from: string;
    to: string;
    monthFrom: string;
    monthTo: string;
    cutoffDate: string | null;
    weekBucket: number | null;
    label: string;
    weekBoundaryNote: string | null;
  };
  filters: {
    teamId: number | null;
    memberId: string | null;
    project: string;
    projectLabel: string | null;
    isProjectFiltered: boolean;
  };
  targetConfig: {
    monthlyTargetPct: number;
    underallocatedThresholdPct: number;
    workingHoursPerDay: number | null;
    workingDaysPerMonth: number | null;
    totalMonthlyHours: number | null;
  };
  freshness: {
    klaarinConnected: boolean;
    hasSyncedTeams: boolean;
    lastTeamSyncAt: string | null;
    lastTimeSyncAt: string | null;
    lastWorkloadSyncAt: string | null;
    lastCalendarSyncAt: string | null;
    isStale: boolean;
    staleReason: string | null;
    unmappedProjectEntriesCount: number;
    coverageNotice: string | null;
  };
  options: {
    teams: { id: number; name: string; parentId: number | null; isSelected: boolean }[];
    members: { id: string; name: string }[];
    projects: { key: string; label: string; externalProjectId: number | null; projectId: string | null; isMapped: boolean }[];
    holidays: { date: string; name: string }[];
  };
  summary: WorkloadDashboardSummary;
  members: WorkloadMemberRow[];
  dailyTrend: DailyWorkloadTrendPoint[];
  projectDistribution: ProjectDistributionSlice[];
  drilldown?: MemberWorkloadDrilldown | null;
}

export function progressBadgeVariant(
  status: MemberProgressClassification,
): "success" | "info" | "warning" | "error" | "neutral" {
  switch (status) {
    case "Target Achieved":
      return "success";
    case "On Track":
      return "info";
    case "Behind Target Pace":
      return "warning";
    case "No Logged Activity":
    case "Data Unavailable":
    case "Unavailable":
    default:
      return "neutral";
  }
}
