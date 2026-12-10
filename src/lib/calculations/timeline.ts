import { commentLines } from "@/features/excel/parser-boundary";
import type {
  CellVisualTone,
  DataSource,
  KlaarinTask,
  ManualOverride,
  Project,
  TimelineCell,
  TimelineEntry,
  TimelineRow,
  WeekBucketConfig,
  WeekBucketNumber,
} from "@/types/domain";
import {
  DEFAULT_WEEK_BUCKETS,
  dateRangesOverlap,
  getWeekBucketBounds,
  pad2,
} from "@/lib/utils/date";
import { normalizeCellColorValue } from "@/lib/utils/timeline-colors";

type WeekBucketBounds = ReturnType<typeof getWeekBucketBounds>;

export function makeCellKey(
  projectId: string,
  rowId: string,
  year: number,
  month: number,
  week: WeekBucketNumber
): string {
  return `${projectId}:${rowId}:${year}-${pad2(month)}-W${week}`;
}

export function formatTaskComments(tasks: KlaarinTask[]): string[] {
  // Verbatim original task titles only — no AI rewriting, summarizing, or classification.
  return tasks.map((task, idx) => `${idx + 1}. ${task.title}`);
}

export function resolveCellVisualTone(params: {
  finalCount: number;
  hasManualOverride: boolean;
  syncedCount: number;
  historicalCount: number;
  manualCount: number;
  plannedCount: number;
}): CellVisualTone {
  const {
    finalCount,
    hasManualOverride,
    syncedCount,
    historicalCount,
    manualCount,
    plannedCount,
  } = params;

  if (hasManualOverride) return "override";
  if (finalCount <= 0) return "empty";
  if (plannedCount > 0 && syncedCount === 0 && historicalCount === 0 && manualCount === 0) {
    return "planned";
  }
  if (syncedCount > 0 || manualCount > 0) {
    return plannedCount === finalCount ? "planned" : "synced";
  }
  if (historicalCount > 0) return "historical";
  return "empty";
}

export interface ComputeCellInput {
  projectId: string;
  rowId: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  entries: TimelineEntry[];
  tasks: KlaarinTask[];
  override?: ManualOverride;
  buckets?: WeekBucketConfig[];
}

function assembleTimelineCell(params: {
  cellKey: string;
  projectId: string;
  rowId: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  bounds: WeekBucketBounds;
  linkedTasks: KlaarinTask[];
  bucketEntries: TimelineEntry[];
  override?: ManualOverride;
}): TimelineCell {
  const {
    cellKey,
    projectId,
    rowId,
    year,
    month,
    week,
    bounds,
    linkedTasks,
    bucketEntries,
    override,
  } = params;

  if (linkedTasks.length === 0 && bucketEntries.length === 0 && override === undefined) {
    return {
      cellKey,
      projectId,
      rowId,
      year,
      month,
      week,
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      dateRangeLabel: bounds.dateRangeLabel,
      syncedCount: 0,
      historicalCount: 0,
      manualCount: 0,
      plannedCount: 0,
      baseCount: 0,
      finalCount: 0,
      hasManualOverride: false,
      overrideReason: "",
      manualComment: "",
      commentJson: null,
      commentHtml: null,
      hasCommentOverride: false,
      hasNewerSourceTasks: false,
      cellColor: null,
      hasComment: false,
      isLocked: false,
      sources: [],
      isMixedSource: false,
      visualTone: "empty",
      entries: [],
      linkedTasks: [],
      generatedComments: [],
      hasDetails: false,
      lastUpdatedAt: null,
    };
  }

  const syncedTaskIds = new Set(linkedTasks.map((t) => t.klaarinTaskId));

  // Deduplication: if an Excel or Manual entry is explicitly linked to a Klaarin task
  // that is already counted in this bucket, exclude it from the count so it is never double-counted.
  const countedEntries = bucketEntries.filter(
    (entry) =>
      !entry.linkedKlaarinTaskId || !syncedTaskIds.has(entry.linkedKlaarinTaskId)
  );

  const syncedCount = linkedTasks.length;
  let historicalCount = 0;
  let manualCount = 0;
  let plannedCount = 0;

  for (const task of linkedTasks) {
    if (task.status === "planned") {
      plannedCount += 1;
    }
  }

  for (const entry of countedEntries) {
    if (entry.source === "excel") {
      historicalCount += entry.excel ? entry.excel.count ?? 0 : 1;
    } else if (entry.source === "manual") {
      manualCount += 1;
    }
    if (entry.isPlanned || entry.status === "planned") {
      plannedCount += 1;
    }
  }

  const baseCount = syncedCount + historicalCount + manualCount;
  const hasManualOverride =
    override !== undefined && override.overriddenCount !== null;
  const finalCount =
    hasManualOverride && override?.overriddenCount !== null
      ? override.overriddenCount
      : baseCount;

  const sourceSet = new Set<DataSource>();
  if (syncedCount > 0) sourceSet.add("klaarin");
  if (bucketEntries.some((e) => e.source === "excel")) sourceSet.add("excel");
  if (manualCount > 0 || hasManualOverride) sourceSet.add("manual");

  const sources = Array.from(sourceSet);
  const isMixedSource = sources.length > 1;

  const visualTone = resolveCellVisualTone({
    finalCount,
    hasManualOverride,
    syncedCount,
    historicalCount,
    manualCount,
    plannedCount,
  });

  const generatedComments = [
    ...formatTaskComments(linkedTasks),
    ...bucketEntries.flatMap((e) => (e.excel ? commentLines(e.excel) : [])),
  ];
  const sourceSnapshot = generatedComments.join("\n");
  const hasCommentOverride = Boolean(override?.hasCommentOverride);
  const hasNewerSourceTasks =
    hasCommentOverride &&
    override?.commentSourceSnapshot !== undefined &&
    override.commentSourceSnapshot !== sourceSnapshot &&
    generatedComments.length > 0;

  const timestamps: string[] = [];
  for (const t of linkedTasks) timestamps.push(t.updatedAt);
  for (const e of bucketEntries) timestamps.push(e.updatedAt);
  if (override?.updatedAt) timestamps.push(override.updatedAt);
  timestamps.sort();
  const lastUpdatedAt = timestamps.length > 0 ? (timestamps[timestamps.length - 1] ?? null) : null;

  const cellColor = normalizeCellColorValue(override?.cellColor);
  const richCommentPlain =
    override?.commentHtml
      ? override.commentHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
      : "";
  const hasComment = hasCommentOverride
    ? Boolean(override?.manualComment.trim()) || Boolean(richCommentPlain)
    : generatedComments.length > 0 ||
      bucketEntries.some((e) => !e.excel && Boolean(e.notes || e.title)) ||
      Boolean(override?.manualComment.trim()) ||
      Boolean(richCommentPlain);

  const hasDetails =
    hasComment ||
    hasManualOverride ||
    Boolean(cellColor && cellColor !== "none") ||
    Boolean(override?.isLocked);

  return {
    cellKey,
    projectId,
    rowId,
    year,
    month,
    week,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    dateRangeLabel: bounds.dateRangeLabel,
    syncedCount,
    historicalCount,
    manualCount,
    plannedCount,
    baseCount,
    finalCount,
    hasManualOverride,
    overrideReason: override?.reason ?? "",
    manualComment: override?.manualComment ?? "",
    commentJson: override?.commentJson ?? null,
    commentHtml: override?.commentHtml ?? null,
    hasCommentOverride,
    hasNewerSourceTasks,
    cellColor,
    hasComment,
    isLocked: override?.isLocked ?? false,
    sources,
    isMixedSource,
    visualTone,
    entries: bucketEntries,
    linkedTasks,
    generatedComments,
    hasDetails,
    lastUpdatedAt,
  };
}

/**
 * Pure domain resolver for a single Master Timeline weekly bucket cell.
 * Guarantees duplicate prevention when a historical/manual entry is explicitly
 * linked to a Klaarin task, and preserves source records underneath overrides.
 */
export function computeTimelineCell(input: ComputeCellInput): TimelineCell {
  const {
    projectId,
    rowId,
    year,
    month,
    week,
    entries,
    tasks,
    override,
    buckets = DEFAULT_WEEK_BUCKETS,
  } = input;

  const bounds = getWeekBucketBounds(year, month, week, buckets);
  const cellKey = makeCellKey(projectId, rowId, year, month, week);

  // Mapped Klaarin tasks active in this cell's row and overlapping this weekly bucket
  const linkedTasks = tasks.filter(
    (task) =>
      task.projectId === projectId &&
      task.rowId === rowId &&
      task.status !== "removed" &&
      dateRangesOverlap(task.startDate, task.deadline, bounds.startDate, bounds.endDate)
  );

  // Manual or historical entries placed in this bucket (either by explicit bucket or date overlap)
  const bucketEntries = entries.filter(
    (entry) =>
      entry.projectId === projectId &&
      entry.rowId === rowId &&
      entry.status !== "removed" &&
      ((entry.year === year && entry.month === month && entry.week === week) ||
        dateRangesOverlap(entry.startDate, entry.endDate, bounds.startDate, bounds.endDate))
  );

  return assembleTimelineCell({
    cellKey,
    projectId,
    rowId,
    year,
    month,
    week,
    bounds,
    linkedTasks,
    bucketEntries,
    override,
  });
}

export interface TimelineIndex {
  cellsByKey: Map<string, TimelineCell>;
  projectBucketTotals: Map<string, number>; // `${projectId}:${year}-${mm}-W${w}`
  projectMonthTotals: Map<string, number>; // `${projectId}:${year}-${mm}`
  excelMonths: Map<string,{firstWeek: WeekBucketNumber; numeric: boolean; marker: boolean; comment: boolean}>;
  rowMonthTotals: Map<string, number>; // `${rowId}:${year}-${mm}`
  grandBucketTotals: Map<string, number>; // `${year}-${mm}-W${w}`
  grandMonthTotals: Map<string, number>; // `${year}-${mm}`
  grandTotal: number;
}

export function buildTimelineIndex(params: {
  projects: Project[];
  rows: TimelineRow[];
  entries: TimelineEntry[];
  tasks: KlaarinTask[];
  overrides: ManualOverride[];
  months: Array<{ year: number; month: number }>;
  buckets?: WeekBucketConfig[];
}): TimelineIndex {
  const {
    projects,
    rows,
    entries,
    tasks,
    overrides,
    months,
    buckets = DEFAULT_WEEK_BUCKETS,
  } = params;

  const overrideMap = new Map<string, ManualOverride>();
  for (const ov of overrides) {
    overrideMap.set(ov.cellKey, ov);
  }

  const rowsByProject = new Map<string, TimelineRow[]>();
  for (const row of rows) {
    const list = rowsByProject.get(row.projectId);
    if (list) list.push(row);
    else rowsByProject.set(row.projectId, [row]);
  }

  const entriesByRow = new Map<string, TimelineEntry[]>();
  for (const entry of entries) {
    if (entry.status === "removed") continue;
    const list = entriesByRow.get(entry.rowId);
    if (list) list.push(entry);
    else entriesByRow.set(entry.rowId, [entry]);
  }

  const tasksByRow = new Map<string, KlaarinTask[]>();
  for (const task of tasks) {
    if (!task.rowId || task.status === "removed") continue;
    const list = tasksByRow.get(task.rowId);
    if (list) list.push(task);
    else tasksByRow.set(task.rowId, [task]);
  }

  const cellsByKey = new Map<string, TimelineCell>();
  const projectBucketTotals = new Map<string, number>();
  const projectMonthTotals = new Map<string, number>();
  const excelMonths: TimelineIndex["excelMonths"] = new Map();
  const rowMonthTotals = new Map<string, number>();
  const grandBucketTotals = new Map<string, number>();
  const grandMonthTotals = new Map<string, number>();
  let grandTotal = 0;

  const weeks: WeekBucketNumber[] = [1, 2, 3, 4];
  // Compute monthly/weekly bounds once per index build instead of redundantly per grid cell.
  const bucketDescriptors = months.flatMap((m) => {
    const monthKey = `${m.year}-${pad2(m.month)}`;
    return weeks.map((week) => ({
      year: m.year,
      month: m.month,
      monthKey,
      week,
      bucketKey: `${monthKey}-W${week}`,
      bounds: getWeekBucketBounds(m.year, m.month, week, buckets),
    }));
  });
  const totalBuckets = bucketDescriptors.length;
  const emptyEntries: TimelineEntry[] = [];
  const emptyTasks: KlaarinTask[] = [];

  for (const project of projects) {
    const projectRows = rowsByProject.get(project.id) ?? [];
    for (const row of projectRows) {
      const rowEntries = entriesByRow.get(row.id);
      const rowTasks = tasksByRow.get(row.id);
      const activeEntries = rowEntries
        ? rowEntries.filter((entry) => entry.projectId === project.id)
        : emptyEntries;
      const activeTasks = rowTasks
        ? rowTasks.filter((task) => task.projectId === project.id)
        : emptyTasks;

      let entriesPerBucket: (TimelineEntry[] | undefined)[] | null = null;
      if (activeEntries.length > 0) {
        entriesPerBucket = new Array<TimelineEntry[] | undefined>(totalBuckets);
        for (const entry of activeEntries) {
          for (let b = 0; b < totalBuckets; b++) {
            const descriptor = bucketDescriptors[b]!;
            if (
              (entry.year === descriptor.year &&
                entry.month === descriptor.month &&
                entry.week === descriptor.week) ||
              dateRangesOverlap(
                entry.startDate,
                entry.endDate,
                descriptor.bounds.startDate,
                descriptor.bounds.endDate
              )
            ) {
              const bucketList = entriesPerBucket[b];
              if (bucketList) bucketList.push(entry);
              else entriesPerBucket[b] = [entry];
            }
          }
        }
      }

      let tasksPerBucket: (KlaarinTask[] | undefined)[] | null = null;
      if (activeTasks.length > 0) {
        tasksPerBucket = new Array<KlaarinTask[] | undefined>(totalBuckets);
        for (const task of activeTasks) {
          for (let b = 0; b < totalBuckets; b++) {
            const bounds = bucketDescriptors[b]!.bounds;
            if (dateRangesOverlap(task.startDate, task.deadline, bounds.startDate, bounds.endDate)) {
              const taskList = tasksPerBucket[b];
              if (taskList) taskList.push(task);
              else tasksPerBucket[b] = [task];
            }
          }
        }
      }

      const rowPrefix = `${project.id}:${row.id}:`;

      for (let b = 0; b < totalBuckets; b++) {
        const descriptor = bucketDescriptors[b]!;
        const cellKey = `${rowPrefix}${descriptor.bucketKey}`;
        const cell = assembleTimelineCell({
          cellKey,
          projectId: project.id,
          rowId: row.id,
          year: descriptor.year,
          month: descriptor.month,
          week: descriptor.week,
          bounds: descriptor.bounds,
          linkedTasks: tasksPerBucket?.[b] ?? emptyTasks,
          bucketEntries: entriesPerBucket?.[b] ?? emptyEntries,
          override: overrideMap.get(cellKey),
        });

        cellsByKey.set(cellKey, cell);

        const excel = cell.entries.find((e) => e.excel)?.excel;
        if (excel) {
          const key = row.id + ":" + descriptor.monthKey;
          const summary = excelMonths.get(key) ?? {
            firstWeek: descriptor.week,
            numeric: false,
            marker: false,
            comment: false,
          };
          summary.numeric ||= excel.count !== null || cell.hasManualOverride;
          summary.marker ||= !!excel.fill;
          summary.comment ||= cell.hasDetails;
          excelMonths.set(key, summary);
        }
        const count = cell.finalCount;
        if (count > 0) {
          const bucketKey = descriptor.bucketKey;
          const monthKey = descriptor.monthKey;
          const projBucketKey = `${project.id}:${bucketKey}`;
          const projMonthKey = `${project.id}:${monthKey}`;
          const rMonthKey = `${row.id}:${monthKey}`;

          projectBucketTotals.set(
            projBucketKey,
            (projectBucketTotals.get(projBucketKey) ?? 0) + count
          );
          projectMonthTotals.set(
            projMonthKey,
            (projectMonthTotals.get(projMonthKey) ?? 0) + count
          );
          rowMonthTotals.set(
            rMonthKey,
            (rowMonthTotals.get(rMonthKey) ?? 0) + count
          );
          grandBucketTotals.set(
            bucketKey,
            (grandBucketTotals.get(bucketKey) ?? 0) + count
          );
          grandMonthTotals.set(
            monthKey,
            (grandMonthTotals.get(monthKey) ?? 0) + count
          );
          grandTotal += count;
        }
      }
    }
  }

  return {
    cellsByKey,
    projectBucketTotals,
    projectMonthTotals,
    excelMonths, rowMonthTotals,
    grandBucketTotals,
    grandMonthTotals,
    grandTotal,
  };
}

export interface PortfolioMetrics {
  totalTrackedProjects: number;
  totalReportedActivities: number; // Sum of weekly cell occurrences (after manual overrides)
  uniqueSyncedKlaarinTasks: number; // Distinct Klaarin ticket IDs
  completedTasks: number;
  activeTasks: number;
  additionalRequests: number; // Unique additional request tasks + unlinked additional entries
  totalEstimatedHours: number;
  totalActualHours: number;
  manualAdjustmentsCount: number;
  weeklyDistribution: Array<{
    week: string;
    reportedActivities: number;
    klaarinSynced: number;
    historical: number;
    manual: number;
  }>;
}

export function computePortfolioMetrics(params: {
  projects: Project[];
  rows: TimelineRow[];
  entries: TimelineEntry[];
  tasks: KlaarinTask[];
  timeEntries: Array<{ projectId: string; date: string; hours: number }>;
  overrides: ManualOverride[];
  startDate: string;
  endDate: string;
  months: Array<{ year: number; month: number }>;
  selectedWeek: WeekBucketNumber | "all";
  buckets?: WeekBucketConfig[];
}): PortfolioMetrics {
  const {
    projects,
    rows,
    entries,
    tasks,
    timeEntries,
    overrides,
    startDate,
    endDate,
    months,
    selectedWeek,
    buckets = DEFAULT_WEEK_BUCKETS,
  } = params;

  const projectIds = new Set(projects.map((p) => p.id));
  const filteredRows = rows.filter((r) => projectIds.has(r.projectId));
  const filteredEntries = entries.filter((e) => projectIds.has(e.projectId));
  const filteredTasks = tasks.filter(
    (t) =>
      projectIds.has(t.projectId) &&
      t.status !== "removed" &&
      dateRangesOverlap(t.startDate, t.deadline, startDate, endDate)
  );
  const filteredOverrides = overrides.filter((o) => projectIds.has(o.projectId));

  const index = buildTimelineIndex({
    projects,
    rows: filteredRows,
    entries: filteredEntries,
    tasks: tasks.filter((t) => projectIds.has(t.projectId)),
    overrides: filteredOverrides,
    months,
    buckets,
  });

  const weeksToInclude: WeekBucketNumber[] =
    selectedWeek === "all" ? [1, 2, 3, 4] : [selectedWeek];

  let totalReportedActivities = 0;
  let manualAdjustmentsCount = 0;

  const weekAgg: Record<
    WeekBucketNumber,
    { reportedActivities: number; klaarinSynced: number; historical: number; manual: number }
  > = {
    1: { reportedActivities: 0, klaarinSynced: 0, historical: 0, manual: 0 },
    2: { reportedActivities: 0, klaarinSynced: 0, historical: 0, manual: 0 },
    3: { reportedActivities: 0, klaarinSynced: 0, historical: 0, manual: 0 },
    4: { reportedActivities: 0, klaarinSynced: 0, historical: 0, manual: 0 },
  };

  for (const cell of index.cellsByKey.values()) {
    if (!weeksToInclude.includes(cell.week)) continue;
    totalReportedActivities += cell.finalCount;
    if (cell.hasManualOverride) {
      manualAdjustmentsCount += 1;
    }
    const bucket = weekAgg[cell.week];
    bucket.reportedActivities += cell.finalCount;
    bucket.klaarinSynced += cell.syncedCount;
    bucket.historical += cell.historicalCount;
    bucket.manual += cell.manualCount;
  }

  // Unique Klaarin task counts (never inflate multi-week tasks into multiple tickets)
  const uniqueTaskIds = new Set(filteredTasks.map((t) => t.klaarinTaskId));
  const completedTasks = filteredTasks.filter((t) => t.status === "completed").length;
  const activeTasks = filteredTasks.filter(
    (t) => t.status === "active" || t.status === "in_review" || t.status === "blocked"
  ).length;

  const additionalRequestTasks = filteredTasks.filter((t) => t.isAdditionalRequest).length;
  const unlinkedAdditionalEntries = filteredEntries.filter(
    (e) =>
      e.isAdditionalRequest &&
      !e.linkedKlaarinTaskId &&
      dateRangesOverlap(e.startDate, e.endDate, startDate, endDate)
  ).reduce((sum,e) => sum + (e.excel ? e.excel.count ?? 0 : 1),0);

  const totalEstimatedHours = filteredTasks.reduce(
    (sum, t) => sum + (t.estimatedHours ?? 0),
    0
  );

  const totalActualHours = timeEntries
    .filter(
      (te) =>
        projectIds.has(te.projectId) &&
        te.date >= startDate &&
        te.date <= endDate
    )
    .reduce((sum, te) => sum + te.hours, 0);

  return {
    totalTrackedProjects: projects.length,
    totalReportedActivities,
    uniqueSyncedKlaarinTasks: uniqueTaskIds.size,
    completedTasks,
    activeTasks,
    additionalRequests: additionalRequestTasks + unlinkedAdditionalEntries,
    totalEstimatedHours: Math.round(totalEstimatedHours * 10) / 10,
    totalActualHours: Math.round(totalActualHours * 10) / 10,
    manualAdjustmentsCount,
    weeklyDistribution: ([1, 2, 3, 4] as WeekBucketNumber[]).map((w) => ({
      week: `W${w}`,
      ...weekAgg[w],
    })),
  };
}
