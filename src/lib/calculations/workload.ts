import type {
  DataSource,
  KlaarinTask,
  Project,
  TaskStatus,
  TeamMember,
  TimeEntry,
  TimelineEntry,
  WeekBucketConfig,
  WeekBucketNumber,
  WorkingCapacity,
  WorkloadStatusLabel,
} from "@/types/domain";
import {
  DEFAULT_WEEK_BUCKETS,
  dateRangesOverlap,
  getWeekBucketBounds,
  getWorkingDatesInRange,
} from "@/lib/utils/date";

export interface MemberWeeklyAllocation {
  week: WeekBucketNumber;
  label: string;
  startDate: string;
  endDate: string;
  workingDays: number;
  capacityHours: number;
  estimatedHours: number;
  actualHours: number;
}

export interface ProjectAllocationSlice {
  projectId: string;
  projectCode: string;
  projectName: string;
  estimatedHours: number;
  actualHours: number;
  taskCount: number;
}

export interface MemberWorkloadReport {
  member: TeamMember;
  dailyCapacityHours: number;
  totalWorkingDays: number;
  availableCapacityHours: number;
  estimatedAssignedHours: number;
  actualRecordedHours: number;
  remainingPlannedCapacityHours: number;
  recordedUtilizationPct: number | null; // null if capacity is 0
  plannedUtilizationPct: number | null;
  activeTaskCount: number;
  completedTaskCount: number;
  unestimatedTaskCount: number;
  statusLabel: WorkloadStatusLabel;
  weekly: MemberWeeklyAllocation[];
  projectBreakdown: ProjectAllocationSlice[];
  assignedTasks: KlaarinTask[];
  manualEntries: TimelineEntry[];
}

export interface TeamWorkloadSummary {
  totalTeamMembers: number;
  totalWorkingCapacityHours: number;
  totalEstimatedAssignedHours: number;
  totalActualRecordedHours: number;
  remainingPlannedCapacityHours: number;
  potentiallyOverallocatedCount: number;
  tasksWithoutEstimatesCount: number;
  historicalActivitiesWithoutPicCount: number;
  members: MemberWorkloadReport[];
}

/**
 * Distributes a multi-day task's estimated hours evenly across its actual working days
 * (using configured working days & holidays, never assuming W1..W4 = 5 days).
 */
export function distributeEstimatedHoursAcrossRange(
  taskStart: string,
  taskEnd: string,
  estimatedHours: number | null,
  targetStart: string,
  targetEnd: string,
  capacity: WorkingCapacity
): number {
  if (estimatedHours === null || estimatedHours <= 0) return 0;
  if (!dateRangesOverlap(taskStart, taskEnd, targetStart, targetEnd)) return 0;

  const taskWorkingDates = getWorkingDatesInRange(taskStart, taskEnd, capacity);
  if (taskWorkingDates.length === 0) {
    // Fallback if task falls solely on weekend/holiday
    return taskStart >= targetStart && taskStart <= targetEnd ? estimatedHours : 0;
  }

  let overlappingDays = 0;
  for (const d of taskWorkingDates) {
    if (d >= targetStart && d <= targetEnd) {
      overlappingDays += 1;
    }
  }

  return (estimatedHours * overlappingDays) / taskWorkingDates.length;
}

export function classifyWorkloadStatus(params: {
  availableCapacityHours: number;
  estimatedAssignedHours: number;
  actualRecordedHours: number;
  unestimatedTaskCount: number;
  activeTaskCount: number;
}): WorkloadStatusLabel {
  const {
    availableCapacityHours,
    estimatedAssignedHours,
    actualRecordedHours,
    unestimatedTaskCount,
    activeTaskCount,
  } = params;

  if (availableCapacityHours <= 0) return "Insufficient Data";

  // Never equate missing records with being idle
  if (
    estimatedAssignedHours === 0 &&
    actualRecordedHours === 0 &&
    (unestimatedTaskCount > 0 || activeTaskCount > 0)
  ) {
    return "Insufficient Data";
  }

  const peakHours = Math.max(estimatedAssignedHours, actualRecordedHours);
  const ratio = peakHours / availableCapacityHours;

  if (ratio > 1.0) return "Potential Overallocation";
  if (ratio >= 0.85) return "Near Capacity";
  if (ratio >= 0.45) return "Within Capacity";
  if (unestimatedTaskCount > 0 && peakHours === 0) return "Insufficient Data";
  return "Low Recorded Allocation";
}

export interface ComputeTeamWorkloadInput {
  year: number;
  month: number;
  members: TeamMember[];
  projects: Project[];
  tasks: KlaarinTask[];
  entries: TimelineEntry[];
  timeEntries: TimeEntry[];
  capacity: WorkingCapacity;
  buckets?: WeekBucketConfig[];
  projectIdFilter?: string | "all";
  memberIdFilter?: string | "all";
  roleFilter?: string | "all";
  statusFilter?: TaskStatus | "all";
  sourceFilter?: DataSource | "all";
}

/**
 * Computes monthly cross-project resource workload while keeping estimated hours
 * strictly separate from actual tracked hours (never summing them together).
 */
export function computeTeamWorkload(
  input: ComputeTeamWorkloadInput
): TeamWorkloadSummary {
  const {
    year,
    month,
    members,
    projects,
    tasks,
    entries,
    timeEntries,
    capacity,
    buckets = DEFAULT_WEEK_BUCKETS,
    projectIdFilter = "all",
    memberIdFilter = "all",
    roleFilter = "all",
    statusFilter = "all",
    sourceFilter = "all",
  } = input;

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const weekDescriptors = ([1, 2, 3, 4] as WeekBucketNumber[]).map((w) =>
    getWeekBucketBounds(year, month, w, buckets)
  );
  const monthStart = weekDescriptors[0]!.startDate;
  const monthEnd = weekDescriptors[3]!.endDate;

  const activeMembers = members.filter((m) => {
    if (!m.active) return false;
    if (memberIdFilter !== "all" && m.id !== memberIdFilter) return false;
    if (roleFilter !== "all" && m.role !== roleFilter) return false;
    return true;
  });

  const periodTasks = tasks.filter((t) => {
    if (t.status === "removed") return false;
    if (projectIdFilter !== "all" && t.projectId !== projectIdFilter) return false;
    if (statusFilter !== "all" && t.status !== statusFilter) return false;
    if (sourceFilter !== "all" && sourceFilter !== "klaarin") return false;
    return dateRangesOverlap(t.startDate, t.deadline, monthStart, monthEnd);
  });

  const periodEntries = entries.filter((e) => {
    if (e.excel && e.assigneeId === null) return false;
    if (e.status === "removed") return false;
    if (projectIdFilter !== "all" && e.projectId !== projectIdFilter) return false;
    if (statusFilter !== "all" && e.status !== statusFilter) return false;
    if (sourceFilter !== "all" && e.source !== sourceFilter) return false;
    return dateRangesOverlap(e.startDate, e.endDate, monthStart, monthEnd);
  });

  const periodTimeEntries = timeEntries.filter((te) => {
    if (projectIdFilter !== "all" && te.projectId !== projectIdFilter) return false;
    if (sourceFilter !== "all" && te.source !== sourceFilter) return false;
    return te.date >= monthStart && te.date <= monthEnd;
  });

  const memberReports: MemberWorkloadReport[] = activeMembers.map((member) => {
    const dailyHours = member.dailyCapacityHours ?? capacity.hoursPerDay;

    const memberTasks = periodTasks.filter((t) => t.assigneeId === member.id);
    // Only unlinked manual/excel entries with an explicit PIC and effort count toward workload
    const memberManualEntries = periodEntries.filter(
      (e) =>
        e.assigneeId === member.id &&
        !e.linkedKlaarinTaskId &&
        (e.source === "manual" || e.source === "excel")
    );
    const memberTimeEntries = periodTimeEntries.filter(
      (te) => te.teamMemberId === member.id
    );

    const weekly: MemberWeeklyAllocation[] = weekDescriptors.map((wd) => {
      const workingDays = getWorkingDatesInRange(
        wd.startDate,
        wd.endDate,
        capacity
      ).length;
      const capHours = round1(workingDays * dailyHours);

      let est = 0;
      for (const task of memberTasks) {
        est += distributeEstimatedHoursAcrossRange(
          task.startDate,
          task.deadline,
          task.estimatedHours,
          wd.startDate,
          wd.endDate,
          capacity
        );
      }
      for (const entry of memberManualEntries) {
        est += distributeEstimatedHoursAcrossRange(
          entry.startDate,
          entry.endDate,
          entry.estimatedHours,
          wd.startDate,
          wd.endDate,
          capacity
        );
      }

      // Actual tracked hours attributed strictly by their recorded date
      let actual = 0;
      for (const te of memberTimeEntries) {
        if (te.date >= wd.startDate && te.date <= wd.endDate) {
          actual += te.hours;
        }
      }

      return {
        week: wd.week,
        label: wd.label,
        startDate: wd.startDate,
        endDate: wd.endDate,
        workingDays,
        capacityHours: capHours,
        estimatedHours: round1(est),
        actualHours: round1(actual),
      };
    });

    const totalWorkingDays = weekly.reduce((s, w) => s + w.workingDays, 0);
    const availableCapacityHours = round1(
      weekly.reduce((s, w) => s + w.capacityHours, 0)
    );
    const estimatedAssignedHours = round1(
      weekly.reduce((s, w) => s + w.estimatedHours, 0)
    );
    const actualRecordedHours = round1(
      weekly.reduce((s, w) => s + w.actualHours, 0)
    );
    const remainingPlannedCapacityHours = round1(
      availableCapacityHours - estimatedAssignedHours
    );

    const recordedUtilizationPct =
      availableCapacityHours > 0
        ? Math.round((actualRecordedHours / availableCapacityHours) * 100)
        : null;
    const plannedUtilizationPct =
      availableCapacityHours > 0
        ? Math.round((estimatedAssignedHours / availableCapacityHours) * 100)
        : null;

    const activeTaskCount = memberTasks.filter(
      (t) =>
        t.status === "active" ||
        t.status === "in_review" ||
        t.status === "blocked"
    ).length;
    const completedTaskCount = memberTasks.filter(
      (t) => t.status === "completed"
    ).length;
    const unestimatedTaskCount = memberTasks.filter(
      (t) => t.estimatedHours === null
    ).length;

    // Cross-project breakdown for this member
    const sliceMap = new Map<string, ProjectAllocationSlice>();
    const ensureSlice = (projectId: string): ProjectAllocationSlice => {
      const existing = sliceMap.get(projectId);
      if (existing) return existing;
      const proj = projectMap.get(projectId);
      const created: ProjectAllocationSlice = {
        projectId,
        projectCode: proj?.code ?? projectId,
        projectName: proj?.name ?? projectId,
        estimatedHours: 0,
        actualHours: 0,
        taskCount: 0,
      };
      sliceMap.set(projectId, created);
      return created;
    };

    for (const task of memberTasks) {
      const slice = ensureSlice(task.projectId);
      slice.taskCount += 1;
      slice.estimatedHours = round1(
        slice.estimatedHours +
          distributeEstimatedHoursAcrossRange(
            task.startDate,
            task.deadline,
            task.estimatedHours,
            monthStart,
            monthEnd,
            capacity
          )
      );
    }

    for (const entry of memberManualEntries) {
      const slice = ensureSlice(entry.projectId);
      slice.taskCount += 1;
      slice.estimatedHours = round1(
        slice.estimatedHours +
          distributeEstimatedHoursAcrossRange(
            entry.startDate,
            entry.endDate,
            entry.estimatedHours,
            monthStart,
            monthEnd,
            capacity
          )
      );
    }

    for (const te of memberTimeEntries) {
      const slice = ensureSlice(te.projectId);
      slice.actualHours = round1(slice.actualHours + te.hours);
    }

    const statusLabel = classifyWorkloadStatus({
      availableCapacityHours,
      estimatedAssignedHours,
      actualRecordedHours,
      unestimatedTaskCount,
      activeTaskCount,
    });

    return {
      member,
      dailyCapacityHours: dailyHours,
      totalWorkingDays,
      availableCapacityHours,
      estimatedAssignedHours,
      actualRecordedHours,
      remainingPlannedCapacityHours,
      recordedUtilizationPct,
      plannedUtilizationPct,
      activeTaskCount,
      completedTaskCount,
      unestimatedTaskCount,
      statusLabel,
      weekly,
      projectBreakdown: Array.from(sliceMap.values()).sort(
        (a, b) =>
          b.estimatedHours + b.actualHours - (a.estimatedHours + a.actualHours)
      ),
      assignedTasks: memberTasks,
      manualEntries: memberManualEntries,
    };
  });

  const totalWorkingCapacityHours = round1(
    memberReports.reduce((s, r) => s + r.availableCapacityHours, 0)
  );
  const totalEstimatedAssignedHours = round1(
    memberReports.reduce((s, r) => s + r.estimatedAssignedHours, 0)
  );
  const totalActualRecordedHours = round1(
    memberReports.reduce((s, r) => s + r.actualRecordedHours, 0)
  );
  const remainingPlannedCapacityHours = round1(
    totalWorkingCapacityHours - totalEstimatedAssignedHours
  );
  const potentiallyOverallocatedCount = memberReports.filter(
    (r) => r.statusLabel === "Potential Overallocation"
  ).length;
  const tasksWithoutEstimatesCount = periodTasks.filter(
    (t) => t.estimatedHours === null
  ).length;
  const historicalActivitiesWithoutPicCount = periodEntries.filter(
    (e) => e.source === "excel" && e.assigneeId === null
  ).length;

  return {
    totalTeamMembers: memberReports.length,
    totalWorkingCapacityHours,
    totalEstimatedAssignedHours,
    totalActualRecordedHours,
    remainingPlannedCapacityHours,
    potentiallyOverallocatedCount,
    tasksWithoutEstimatesCount,
    historicalActivitiesWithoutPicCount,
    members: memberReports,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
