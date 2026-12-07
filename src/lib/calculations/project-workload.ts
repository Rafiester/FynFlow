import type {
  ActivityStatusMaster,
  KlaarinTask,
  ManualOverride,
  Project,
  ProjectIntegration,
  TimeEntry,
  TimelineEntry,
  TimelineRow,
  WeekBucketConfig,
  WeekBucketNumber,
  WorkingCapacity,
} from "@/types/domain";
import {
  DEFAULT_WEEK_BUCKETS,
  type MonthDescriptor,
  dateRangesOverlap,
  getDaysInMonth,
  getWeekBucketBounds,
  toIsoDate,
} from "@/lib/utils/date";
import { DEFAULT_ACTIVITY_STATUSES } from "@/lib/utils/status-colors";
import { buildTimelineIndex } from "@/lib/calculations/timeline";
import { distributeEstimatedHoursAcrossRange } from "@/lib/calculations/workload";

export type OverviewMetric = "tasks" | "hours";
export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;

export interface WorkloadBucketCell {
  key: string; // YYYY-MM-W# or YYYY-MM
  label: string;
  shortLabel: string;
  startDate: string;
  endDate: string;
  hasCoverage: boolean;
  taskCount: number | null;
  estimatedHours: number | null;
  actualHours: number;
  unestimatedTaskCount: number;
  tasks: KlaarinTask[];
}

export interface ProjectWorkloadRow {
  project: Project;
  displayName: string;
  hasKlaarinIntegration: boolean;
  syncStartDate: string | null;
  weeklyCells: Map<string, WorkloadBucketCell>; // key: YYYY-MM-W#
  monthlyCells: Map<string, WorkloadBucketCell>; // key: YYYY-MM
  weeklyOccurrenceTotal: number | null;
  uniquePeriodTaskTotal: number | null;
  estimatedHoursTotal: number | null;
  actualHoursTotal: number;
  unestimatedPeriodTaskCount: number;
  unscheduledTaskCount: number;
  hasIncompleteCoverage: boolean;
}

export interface PortfolioBucketSummary {
  key: string;
  label: string;
  shortLabel: string;
  taskTotal: number | null;
  estimatedHoursTotal: number | null;
  actualHoursTotal: number;
  hasIncompleteCoverage: boolean;
}

export interface ProjectWorkloadSummary {
  months: MonthDescriptor[];
  rows: ProjectWorkloadRow[];
  portfolioWeekly: PortfolioBucketSummary[];
  portfolioMonthly: PortfolioBucketSummary[];
  portfolioWeeklyOccurrenceTotal: number | null;
  portfolioUniquePeriodTaskTotal: number | null;
  portfolioEstimatedHoursTotal: number | null;
  hasIncompleteCoverage: boolean;
  totalUnscheduledTasks: number;
  maxWeeklyTasks: number;
  maxMonthlyTasks: number;
  maxWeeklyHours: number;
  maxMonthlyHours: number;
}

export interface ComputeProjectWorkloadInput {
  projects: Project[];
  integrations: ProjectIntegration[];
  tasks: KlaarinTask[];
  timeEntries: TimeEntry[];
  months: MonthDescriptor[];
  capacity: WorkingCapacity;
  buckets?: WeekBucketConfig[];
}

const WEEKS: WeekBucketNumber[] = [1, 2, 3, 4];
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function getDisplayProjectName(project: Project): string {
  const prefix = `${project.code} — `;
  return project.name.startsWith(prefix)
    ? project.name.slice(prefix.length)
    : project.name;
}

function isScheduledTask(task: KlaarinTask): boolean {
  return (
    ISO_DATE_RE.test(task.startDate) &&
    ISO_DATE_RE.test(task.deadline) &&
    task.deadline >= task.startDate
  );
}

function isIncludedKlaarinTask(task: KlaarinTask): boolean {
  const normalizedStatus = String(task.status).toLowerCase();
  return (
    normalizedStatus !== "removed" &&
    normalizedStatus !== "cancelled" &&
    normalizedStatus !== "deleted"
  );
}

export function getHeatmapLevel(
  value: number | null,
  maxValue: number
): HeatmapLevel {
  if (value === null || value <= 0 || maxValue <= 0) return 0;
  const ratio = value / maxValue;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

/**
 * Pure domain calculation for the Weekly / Monthly Project Workload Overview.
 * Derives all metrics strictly from KlaarinTask records (and TimeEntry for separate
 * actual hours in the detail modal), never from Master Timeline overrides or Excel counts.
 */
export function computeProjectWorkloadSummary(
  input: ComputeProjectWorkloadInput
): ProjectWorkloadSummary {
  const {
    projects,
    integrations,
    tasks,
    timeEntries,
    months,
    capacity,
    buckets = DEFAULT_WEEK_BUCKETS,
  } = input;

  const integrationByProject = new Map(
    integrations.map((i) => [i.projectId, i])
  );

  // Deduplicate Klaarin tasks by klaarinTaskId per project and exclude cancelled/deleted
  const scheduledTasksByProject = new Map<string, KlaarinTask[]>();
  const unscheduledCountByProject = new Map<string, number>();

  for (const task of tasks) {
    if (!isIncludedKlaarinTask(task)) continue;
    if (!isScheduledTask(task)) {
      unscheduledCountByProject.set(
        task.projectId,
        (unscheduledCountByProject.get(task.projectId) ?? 0) + 1
      );
      continue;
    }
    const list = scheduledTasksByProject.get(task.projectId);
    if (list) {
      if (!list.some((t) => t.klaarinTaskId === task.klaarinTaskId)) {
        list.push(task);
      }
    } else {
      scheduledTasksByProject.set(task.projectId, [task]);
    }
  }

  const timeEntriesByProject = new Map<string, TimeEntry[]>();
  for (const entry of timeEntries) {
    const list = timeEntriesByProject.get(entry.projectId);
    if (list) list.push(entry);
    else timeEntriesByProject.set(entry.projectId, [entry]);
  }

  // Precompute weekly & monthly descriptors
  const weekDescriptors = months.flatMap((m) =>
    WEEKS.map((w) => {
      const bounds = getWeekBucketBounds(m.year, m.month, w, buckets);
      return {
        month: m,
        week: w,
        key: `${m.key}-W${w}`,
        label: `${m.label} W${w}`,
        shortLabel: `${m.shortLabel.split(" ")[0]} W${w}`,
        startDate: bounds.startDate,
        endDate: bounds.endDate,
      };
    })
  );

  const monthDescriptors = months.map((m) => ({
    month: m,
    key: m.key,
    label: m.label,
    shortLabel: m.shortLabel,
    startDate: toIsoDate(m.year, m.month, 1),
    endDate: toIsoDate(m.year, m.month, getDaysInMonth(m.year, m.month)),
  }));

  const periodStart = monthDescriptors[0]?.startDate ?? "";
  const periodEnd =
    monthDescriptors[monthDescriptors.length - 1]?.endDate ?? "";

  let maxWeeklyTasks = 0;
  let maxMonthlyTasks = 0;
  let maxWeeklyHours = 0;
  let maxMonthlyHours = 0;
  let totalUnscheduledTasks = 0;

  const portfolioUniqueTaskIds = new Set<string>();
  let anyProjectHasPeriodCoverage = false;
  let overallIncompleteCoverage = false;

  const rows: ProjectWorkloadRow[] = projects.map((project) => {
    const integration = integrationByProject.get(project.id);
    const projectTasks = scheduledTasksByProject.get(project.id) ?? [];
    const projectTimeEntries = timeEntriesByProject.get(project.id) ?? [];
    const unscheduledTaskCount = unscheduledCountByProject.get(project.id) ?? 0;
    totalUnscheduledTasks += unscheduledTaskCount;

    const hasKlaarinIntegration =
      project.integrationMode === "klaarin_connected" ||
      project.klaarinProjectId !== null ||
      integration?.mode === "klaarin_connected";
    const syncStartDate =
      integration?.syncStartDate ?? project.syncStartDate ?? null;

    const weeklyCells = new Map<string, WorkloadBucketCell>();
    const monthlyCells = new Map<string, WorkloadBucketCell>();

    let weeklyOccurrenceSum = 0;
    let coveredWeeksCount = 0;
    let projectIncompleteCoverage = false;

    for (const wd of weekDescriptors) {
      const matchingTasks = projectTasks.filter((t) =>
        dateRangesOverlap(t.startDate, t.deadline, wd.startDate, wd.endDate)
      );

      // Historical coverage check:
      // Standalone projects without Klaarin integration have no coverage unless tasks exist.
      // Connected projects before syncStartDate with 0 tasks have unavailable historical coverage.
      const isBeforeSyncStart =
        syncStartDate !== null && wd.endDate < syncStartDate;
      const hasCoverage =
        matchingTasks.length > 0 ||
        (hasKlaarinIntegration && !isBeforeSyncStart);

      if (!hasCoverage) {
        projectIncompleteCoverage = true;
      } else {
        coveredWeeksCount += 1;
      }

      const taskCount = hasCoverage ? matchingTasks.length : null;
      let estHoursSum = 0;
      let unestimatedCount = 0;
      for (const t of matchingTasks) {
        if (t.estimatedHours === null) {
          unestimatedCount += 1;
        } else {
          estHoursSum += distributeEstimatedHoursAcrossRange(
            t.startDate,
            t.deadline,
            t.estimatedHours,
            wd.startDate,
            wd.endDate,
            capacity
          );
        }
      }
      const estimatedHours = hasCoverage ? round1(estHoursSum) : null;

      let actualHours = 0;
      for (const te of projectTimeEntries) {
        if (te.date >= wd.startDate && te.date <= wd.endDate) {
          actualHours += te.hours;
        }
      }

      if (taskCount !== null) {
        weeklyOccurrenceSum += taskCount;
        if (taskCount > maxWeeklyTasks) maxWeeklyTasks = taskCount;
      }
      if (estimatedHours !== null && estimatedHours > maxWeeklyHours) {
        maxWeeklyHours = estimatedHours;
      }

      weeklyCells.set(wd.key, {
        key: wd.key,
        label: wd.label,
        shortLabel: wd.shortLabel,
        startDate: wd.startDate,
        endDate: wd.endDate,
        hasCoverage,
        taskCount,
        estimatedHours,
        actualHours: round1(actualHours),
        unestimatedTaskCount: unestimatedCount,
        tasks: matchingTasks,
      });
    }

    for (const md of monthDescriptors) {
      const matchingTasks = projectTasks.filter((t) =>
        dateRangesOverlap(t.startDate, t.deadline, md.startDate, md.endDate)
      );
      const isBeforeSyncStart =
        syncStartDate !== null && md.endDate < syncStartDate;
      const hasCoverage =
        matchingTasks.length > 0 ||
        (hasKlaarinIntegration && !isBeforeSyncStart);

      const taskCount = hasCoverage ? matchingTasks.length : null;
      let estHoursSum = 0;
      let unestimatedCount = 0;
      for (const t of matchingTasks) {
        if (t.estimatedHours === null) {
          unestimatedCount += 1;
        } else {
          estHoursSum += distributeEstimatedHoursAcrossRange(
            t.startDate,
            t.deadline,
            t.estimatedHours,
            md.startDate,
            md.endDate,
            capacity
          );
        }
      }
      const estimatedHours = hasCoverage ? round1(estHoursSum) : null;

      let actualHours = 0;
      for (const te of projectTimeEntries) {
        if (te.date >= md.startDate && te.date <= md.endDate) {
          actualHours += te.hours;
        }
      }

      if (taskCount !== null && taskCount > maxMonthlyTasks) {
        maxMonthlyTasks = taskCount;
      }
      if (estimatedHours !== null && estimatedHours > maxMonthlyHours) {
        maxMonthlyHours = estimatedHours;
      }

      monthlyCells.set(md.key, {
        key: md.key,
        label: md.label,
        shortLabel: md.shortLabel,
        startDate: md.startDate,
        endDate: md.endDate,
        hasCoverage,
        taskCount,
        estimatedHours,
        actualHours: round1(actualHours),
        unestimatedTaskCount: unestimatedCount,
        tasks: matchingTasks,
      });
    }

    // Period-level unique tasks & total estimated hours
    const periodTasks =
      periodStart && periodEnd
        ? projectTasks.filter((t) =>
            dateRangesOverlap(t.startDate, t.deadline, periodStart, periodEnd)
          )
        : [];

    let periodEstSum = 0;
    let periodUnestimated = 0;
    for (const t of periodTasks) {
      if (coveredWeeksCount > 0) {
        portfolioUniqueTaskIds.add(`${project.id}:${t.klaarinTaskId}`);
      }
      if (t.estimatedHours === null) {
        periodUnestimated += 1;
      } else if (periodStart && periodEnd) {
        periodEstSum += distributeEstimatedHoursAcrossRange(
          t.startDate,
          t.deadline,
          t.estimatedHours,
          periodStart,
          periodEnd,
          capacity
        );
      }
    }

    let periodActualHours = 0;
    if (periodStart && periodEnd) {
      for (const te of projectTimeEntries) {
        if (te.date >= periodStart && te.date <= periodEnd) {
          periodActualHours += te.hours;
        }
      }
    }

    const hasAnyCoverage = coveredWeeksCount > 0;
    if (hasAnyCoverage) anyProjectHasPeriodCoverage = true;
    if (projectIncompleteCoverage) overallIncompleteCoverage = true;

    return {
      project,
      displayName: getDisplayProjectName(project),
      hasKlaarinIntegration,
      syncStartDate,
      weeklyCells,
      monthlyCells,
      weeklyOccurrenceTotal: hasAnyCoverage ? weeklyOccurrenceSum : null,
      uniquePeriodTaskTotal: hasAnyCoverage ? periodTasks.length : null,
      estimatedHoursTotal: hasAnyCoverage ? round1(periodEstSum) : null,
      actualHoursTotal: round1(periodActualHours),
      unestimatedPeriodTaskCount: periodUnestimated,
      unscheduledTaskCount,
      hasIncompleteCoverage: projectIncompleteCoverage,
    };
  });

  // Portfolio Weekly Rollups
  const portfolioWeekly: PortfolioBucketSummary[] = weekDescriptors.map((wd) => {
    let taskSum = 0;
    let hoursSum = 0;
    let actualSum = 0;
    let anyCovered = false;
    let incomplete = false;

    for (const row of rows) {
      const cell = row.weeklyCells.get(wd.key);
      if (!cell || !cell.hasCoverage) {
        incomplete = true;
        continue;
      }
      anyCovered = true;
      taskSum += cell.taskCount ?? 0;
      hoursSum += cell.estimatedHours ?? 0;
      actualSum += cell.actualHours;
    }

    return {
      key: wd.key,
      label: wd.label,
      shortLabel: wd.shortLabel,
      taskTotal: anyCovered ? taskSum : null,
      estimatedHoursTotal: anyCovered ? round1(hoursSum) : null,
      actualHoursTotal: round1(actualSum),
      hasIncompleteCoverage: incomplete,
    };
  });

  // Portfolio Monthly Rollups
  const portfolioMonthly: PortfolioBucketSummary[] = monthDescriptors.map(
    (md) => {
      let taskSum = 0;
      let hoursSum = 0;
      let actualSum = 0;
      let anyCovered = false;
      let incomplete = false;

      for (const row of rows) {
        const cell = row.monthlyCells.get(md.key);
        if (!cell || !cell.hasCoverage) {
          incomplete = true;
          continue;
        }
        anyCovered = true;
        taskSum += cell.taskCount ?? 0;
        hoursSum += cell.estimatedHours ?? 0;
        actualSum += cell.actualHours;
      }

      return {
        key: md.key,
        label: md.label,
        shortLabel: md.shortLabel,
        taskTotal: anyCovered ? taskSum : null,
        estimatedHoursTotal: anyCovered ? round1(hoursSum) : null,
        actualHoursTotal: round1(actualSum),
        hasIncompleteCoverage: incomplete,
      };
    }
  );

  const portfolioWeeklyOccurrenceTotal = anyProjectHasPeriodCoverage
    ? rows.reduce((sum, r) => sum + (r.weeklyOccurrenceTotal ?? 0), 0)
    : null;

  const portfolioEstimatedHoursTotal = anyProjectHasPeriodCoverage
    ? round1(rows.reduce((sum, r) => sum + (r.estimatedHoursTotal ?? 0), 0))
    : null;

  return {
    months,
    rows,
    portfolioWeekly,
    portfolioMonthly,
    portfolioWeeklyOccurrenceTotal,
    portfolioUniquePeriodTaskTotal: anyProjectHasPeriodCoverage
      ? portfolioUniqueTaskIds.size
      : null,
    portfolioEstimatedHoursTotal,
    hasIncompleteCoverage: overallIncompleteCoverage,
    totalUnscheduledTasks,
    maxWeeklyTasks,
    maxMonthlyTasks,
    maxWeeklyHours,
    maxMonthlyHours,
  };
}

export interface StatusDistributionItem {
  id: string;
  name: string;
  colorHex: string;
  count: number;
  percentage: number;
}

export interface OverviewExecutiveSummary {
  totalProjects: number;
  totalTasks: number | null;
  totalActivities: number;
  additionalRequests: number;
  onProgressCount: number;
  pendingCount: number;
  totalStatusRows: number;
  statusDistribution: StatusDistributionItem[];
}

export interface ComputeOverviewExecutiveInput {
  projects: Project[];
  timelineRows: TimelineRow[];
  timelineEntries: TimelineEntry[];
  klaarinTasks: KlaarinTask[];
  manualOverrides: ManualOverride[];
  statuses: ActivityStatusMaster[];
  months: MonthDescriptor[];
  buckets?: WeekBucketConfig[];
  workloadSummary: ProjectWorkloadSummary;
}

/**
 * Computes the 6 executive KPI metrics and Activity Status distribution for the Overview page.
 * - Total Tasks uses unique Klaarin tickets from workloadSummary (never repeated weekly occurrences).
 * - Total Activities & Additional Requests use final Master Timeline counts (including Excel & overrides).
 * - On Progress, Pending, and Status Distribution use distinct TimelineRow reporting statuses by stable ID.
 */
export function computeOverviewExecutiveSummary(
  input: ComputeOverviewExecutiveInput
): OverviewExecutiveSummary {
  const {
    projects,
    timelineRows,
    timelineEntries,
    klaarinTasks,
    manualOverrides,
    statuses,
    months,
    buckets = DEFAULT_WEEK_BUCKETS,
    workloadSummary,
  } = input;

  const projectIds = new Set(projects.map((p) => p.id));
  const relevantRows =
    months.length > 0
      ? timelineRows.filter((r) => projectIds.has(r.projectId))
      : [];

  const timelineIndex = buildTimelineIndex({
    projects,
    rows: relevantRows,
    entries: timelineEntries,
    tasks: klaarinTasks,
    overrides: manualOverrides,
    months,
    buckets,
  });

  let additionalRequests = 0;
  for (const row of relevantRows) {
    if (!row.isAdditionalRequest) continue;
    for (const m of months) {
      additionalRequests +=
        timelineIndex.rowMonthTotals.get(`${row.id}:${m.key}`) ?? 0;
    }
  }

  const orderedStatuses = [...(statuses.length > 0 ? statuses : DEFAULT_ACTIVITY_STATUSES)].sort(
    (a, b) => a.order - b.order
  );
  const statusesById = new Map(orderedStatuses.map((s) => [s.id, s]));

  // Count distinct activity rows per stable statusId
  const countByStatusId = new Map<string, number>();
  let unassignedCount = 0;

  for (const row of relevantRows) {
    if (row.statusId && statusesById.has(row.statusId)) {
      countByStatusId.set(
        row.statusId,
        (countByStatusId.get(row.statusId) ?? 0) + 1
      );
    } else {
      unassignedCount += 1;
    }
  }

  const onProgressStatus =
    statusesById.get("status-on-progress") ??
    orderedStatuses.find((s) => s.name.trim().toLowerCase() === "on progress");
  const pendingStatus =
    statusesById.get("status-pending") ??
    orderedStatuses.find((s) => s.name.trim().toLowerCase() === "pending");

  const onProgressCount = onProgressStatus
    ? (countByStatusId.get(onProgressStatus.id) ?? 0)
    : 0;
  const pendingCount = pendingStatus
    ? (countByStatusId.get(pendingStatus.id) ?? 0)
    : 0;

  const totalStatusRows = relevantRows.length;
  const statusDistribution: StatusDistributionItem[] = [];

  for (const s of orderedStatuses) {
    const count = countByStatusId.get(s.id) ?? 0;
    if (s.isArchived && count === 0) continue;
    statusDistribution.push({
      id: s.id,
      name: s.name,
      colorHex: s.colorHex,
      count,
      percentage: totalStatusRows > 0 ? (count / totalStatusRows) * 100 : 0,
    });
  }

  if (unassignedCount > 0) {
    statusDistribution.push({
      id: "unassigned",
      name: "Unassigned",
      colorHex: "#A1A1AA",
      count: unassignedCount,
      percentage:
        totalStatusRows > 0 ? (unassignedCount / totalStatusRows) * 100 : 0,
    });
  }

  return {
    totalProjects: projects.length,
    totalTasks: workloadSummary.portfolioUniquePeriodTaskTotal,
    totalActivities: timelineIndex.grandTotal,
    additionalRequests,
    onProgressCount,
    pendingCount,
    totalStatusRows,
    statusDistribution,
  };
}
