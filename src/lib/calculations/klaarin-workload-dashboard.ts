import { getDayOfWeekUtc, getDaysInMonth, pad2, toIsoDate } from "@/lib/utils/date";
import type {
  DailyWorkloadTrendPoint, DrilldownTaskBreakdown, MemberProgressClassification,
  MemberWorkloadDrilldown, NativeMemberWorkloadSummary, ProjectDistributionSlice,
  WorkloadDashboardResponse, WorkloadDashboardSummary, WorkloadMemberRow,
  WorkloadViewMode,
} from "@/features/klaarin/workload-dashboard-model";
import type { KlaarinCalendarHolidayRow, KlaarinTeamRecord } from "@/features/klaarin/workload-model";
import {
  MONTHLY_WORKLOAD_TARGET_PCT, allocateTimeEntrySecondsByJakartaDay,
  extractSyncedTaskHours, getJakartaDateString, resolveDescendantTeamIds,
  resolveMonthTargetBaseline,
} from "./klaarin-workload";

export interface DashboardCalcTimeEntry {
  external_entry_id: number;
  external_user_id: string;
  external_task_id: number;
  external_project_id: number | null;
  project_id: string | null;
  start_at: string;
  end_at: string | null;
  duration_seconds: number | null;
  is_running: boolean;
  task_is_archived: boolean;
}

export interface DashboardCalcSnapshot {
  external_user_id: string;
  display_name: string | null;
  workspace_role: string | null;
  period_mode: "daily" | "monthly";
  period_from: string;
  period_to: string;
  external_project_id: number;
  task_count: number;
  todo_hours: number;
  in_progress_hours: number;
  internal_review_hours: number;
  client_review_hours: number;
  completed_hours: number;
  active_hours: number;
  remaining_hours: number;
  total_capacity_hours: number;
  utilization_percentage: number;
  unavailable_reason: "leave" | "holiday" | null;
  working_hours_per_day: number;
  working_days_per_month: number;
  total_monthly_hours: number;
  time_data_available: boolean;
  retrieved_at: string;
}

export interface DashboardCalcTask {
  external_task_id: number;
  external_project_id: number;
  project_id: string;
  payload: Record<string, unknown> | null;
}

export interface DashboardCalcInput {
  mode: WorkloadViewMode;
  periodFrom: string;
  periodTo: string;
  monthFrom: string;
  monthTo: string;
  cutoffDate: string | null;
  weekBucket: number | null;
  periodLabel: string;
  teamIdFilter: number | null;
  memberIdFilter: string | null;
  projectFilter: string; // "all" | "ext:<id>" | "local:<id>"
  drilldownMemberId?: string | null;
  monthlyTargetPct?: number;
  underallocatedThresholdPct?: number;
  workingDays?: number[]; // 0=Sun..6=Sat, default [1,2,3,4,5]
  klaarinConnected: boolean;
  teams: KlaarinTeamRecord[];
  members: { external_user_id: string; display_name: string | null; workspace_role: string | null; is_active: boolean; last_synced_at: string }[];
  memberships: { external_team_id: number; external_user_id: string }[];
  timeEntries: DashboardCalcTimeEntry[];
  snapshots: DashboardCalcSnapshot[];
  holidays: KlaarinCalendarHolidayRow[];
  tasks: DashboardCalcTask[];
  projectLinks: { project_id: string; external_project_id: number; external_project_name: string; localName?: string; localCode?: string }[];
  freshness: {
    lastTeamSyncAt: string | null;
    lastTimeSyncAt: string | null;
    lastWorkloadSyncAt: string | null;
    lastCalendarSyncAt: string | null;
    referenceNowMs?: number;
  };
}

const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5];
const EPSILON = 1e-9;

function enumerateDates(from: string, to: string): string[] {
  const result: string[] = [];
  if (from > to) return result;
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  let guard = 0;
  while (cursor <= end && guard < 400) {
    result.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return result;
}

function countScheduleStats(
  from: string,
  to: string,
  workingDaySet: Set<number>,
  holidaySet: Set<string>,
): { scheduledWeekdays: number; effectiveWorkingDays: number; holidayWorkingDays: number } {
  if (from > to) return { scheduledWeekdays: 0, effectiveWorkingDays: 0, holidayWorkingDays: 0 };
  let scheduledWeekdays = 0;
  let effectiveWorkingDays = 0;
  let holidayWorkingDays = 0;
  for (const day of enumerateDates(from, to)) {
    if (!workingDaySet.has(getDayOfWeekUtc(day))) continue;
    scheduledWeekdays += 1;
    if (holidaySet.has(day)) holidayWorkingDays += 1;
    else effectiveWorkingDays += 1;
  }
  return { scheduledWeekdays, effectiveWorkingDays, holidayWorkingDays };
}

function parseProjectFilter(projectFilter: string): { kind: "all" } | { kind: "ext"; id: number } | { kind: "local"; id: string } {
  if (!projectFilter || projectFilter === "all") return { kind: "all" };
  if (projectFilter.startsWith("ext:")) {
    const id = Number(projectFilter.slice(4));
    if (Number.isInteger(id) && id > 0) return { kind: "ext", id };
  }
  if (projectFilter.startsWith("local:") && projectFilter.length > 6) {
    return { kind: "local", id: projectFilter.slice(6) };
  }
  return { kind: "all" };
}

function entryMatchesProject(
  entry: Pick<DashboardCalcTimeEntry, "external_project_id" | "project_id">,
  parsed: ReturnType<typeof parseProjectFilter>,
  linkByExternalId: Map<number, { project_id: string }>,
): boolean {
  if (parsed.kind === "all") return true;
  if (parsed.kind === "ext") return entry.external_project_id === parsed.id;
  if (entry.project_id === parsed.id) return true;
  if (entry.external_project_id !== null) {
    return linkByExternalId.get(entry.external_project_id)?.project_id === parsed.id;
  }
  return false;
}

function taskMatchesProject(
  task: Pick<DashboardCalcTask, "external_project_id" | "project_id">,
  parsed: ReturnType<typeof parseProjectFilter>,
): boolean {
  if (parsed.kind === "all") return true;
  if (parsed.kind === "ext") return task.external_project_id === parsed.id;
  return task.project_id === parsed.id;
}

function taskOverlapsPeriod(payload: Record<string, unknown>, periodFrom: string, periodTo: string, mode: WorkloadViewMode): boolean {
  const rawStart = typeof payload.startDate === "string" && payload.startDate ? payload.startDate.slice(0, 10) : null;
  const rawDeadline = typeof payload.deadline === "string" && payload.deadline ? payload.deadline.slice(0, 10) : null;
  if (!rawStart && !rawDeadline) {
    // Tasks with no dates are included at monthly/custom granularity so unscheduled assignments stay visible without repeating per day.
    return mode === "monthly" || mode === "custom";
  }
  const start = rawStart ?? rawDeadline!;
  const end = rawDeadline ?? rawStart!;
  return start <= periodTo && end >= periodFrom;
}

export function resolveMemberProgressStatus(params: {
  unavailableReason: "leave" | "holiday" | "zero_capacity" | null;
  effectivePeriodCapacityHours: number | null;
  fullMonthCapacityHours: number | null;
  elapsedMonthCapacityHours: number | null;
  actualPeriodHours: number | null;
  actualMonthHours: number | null;
  actualMonthToCutoffHours: number | null;
  expectedHoursThroughElapsed: number | null;
  monthlyTargetPct: number;
}): MemberProgressClassification {
  if (params.unavailableReason === "leave" || params.unavailableReason === "holiday" || params.unavailableReason === "zero_capacity") {
    return "Unavailable";
  }
  if (
    params.effectivePeriodCapacityHours === null ||
    params.fullMonthCapacityHours === null ||
    params.actualPeriodHours === null ||
    params.actualMonthHours === null
  ) {
    return "Data Unavailable";
  }
  if (params.effectivePeriodCapacityHours === 0) return "Unavailable";

  const fullMonthUtil =
    params.fullMonthCapacityHours > 0
      ? (params.actualMonthHours / params.fullMonthCapacityHours) * 100
      : null;
  if (fullMonthUtil !== null && fullMonthUtil + EPSILON >= params.monthlyTargetPct) {
    return "Target Achieved";
  }
  if (params.actualPeriodHours === 0 && params.actualMonthHours === 0) {
    return "No Logged Activity";
  }
  if (
    params.elapsedMonthCapacityHours !== null &&
    params.elapsedMonthCapacityHours > 0 &&
    params.expectedHoursThroughElapsed !== null &&
    params.actualMonthToCutoffHours !== null
  ) {
    return params.actualMonthToCutoffHours + EPSILON >= params.expectedHoursThroughElapsed
      ? "On Track"
      : "Behind Target Pace";
  }
  // Future or zero-elapsed period where no hours are expected yet
  return "On Track";
}

export function computeKlaarinWorkloadDashboard(input: DashboardCalcInput): WorkloadDashboardResponse {
  const monthlyTargetPct = input.monthlyTargetPct ?? MONTHLY_WORKLOAD_TARGET_PCT;
  const underallocatedThresholdPct = input.underallocatedThresholdPct ?? 50;
  const workingDaySet = new Set(input.workingDays?.length ? input.workingDays : DEFAULT_WORKING_DAYS);
  const holidaySet = new Set(input.holidays.map((h) => h.holiday_date));
  const parsedProject = parseProjectFilter(input.projectFilter);
  const isProjectFiltered = parsedProject.kind !== "all";

  const linkByExternalId = new Map(input.projectLinks.map((l) => [l.external_project_id, l]));
  const linkByLocalId = new Map(input.projectLinks.map((l) => [l.project_id, l]));
  const teamMap = new Map(input.teams.map((t) => [t.external_team_id, t]));

  // Resolve visible teams (filter override OR saved selection OR all synced teams).
  const rootTeamIds = input.teamIdFilter !== null
    ? [input.teamIdFilter]
    : input.teams.filter((t) => t.is_selected).map((t) => t.external_team_id);
  const resolvedTeamSet = new Set(
    rootTeamIds.length > 0
      ? resolveDescendantTeamIds(input.teams, rootTeamIds)
      : input.teams.map((t) => t.external_team_id),
  );

  const memberTeamsMap = new Map<string, Set<number>>();
  for (const m of input.memberships) {
    if (rootTeamIds.length > 0 && !resolvedTeamSet.has(m.external_team_id)) continue;
    const set = memberTeamsMap.get(m.external_user_id) ?? new Set<number>();
    set.add(m.external_team_id);
    memberTeamsMap.set(m.external_user_id, set);
  }

  // Deduplicated members belonging to selected team(s) + optional member filter.
  const scopeMembers = input.members.filter((m) =>
    rootTeamIds.length === 0 || memberTeamsMap.has(m.external_user_id),
  );
  const filteredMembers = input.memberIdFilter
    ? scopeMembers.filter((m) => m.external_user_id === input.memberIdFilter)
    : scopeMembers;

  // Deduplicate time entries by external_entry_id & partition into period vs month vs cutoff.
  const dedupEntries = new Map<number, DashboardCalcTimeEntry>();
  for (const entry of input.timeEntries) {
    if (!dedupEntries.has(entry.external_entry_id)) dedupEntries.set(entry.external_entry_id, entry);
  }

  // Determine Klaarin native settings & exact-match snapshots (prefer unfiltered project=0 snapshots).
  const fullMonthSnapByUser = new Map<string, DashboardCalcSnapshot>();
  const exactPeriodSnapByUser = new Map<string, DashboardCalcSnapshot>();
  let referenceSnap: DashboardCalcSnapshot | null = null;
  for (const snap of input.snapshots) {
    if (snap.external_project_id === 0 && !referenceSnap) referenceSnap = snap;
    if (snap.external_project_id === 0 && snap.period_from === input.monthFrom && snap.period_to === input.monthTo && !fullMonthSnapByUser.has(snap.external_user_id)) {
      fullMonthSnapByUser.set(snap.external_user_id, snap);
    }
    if (snap.external_project_id === 0 && snap.period_from === input.periodFrom && snap.period_to === input.periodTo && !exactPeriodSnapByUser.has(snap.external_user_id)) {
      exactPeriodSnapByUser.set(snap.external_user_id, snap);
    }
  }

  const workingHoursPerDay = referenceSnap && referenceSnap.working_hours_per_day > 0
    ? Number(referenceSnap.working_hours_per_day)
    : null;

  const periodSched = countScheduleStats(input.periodFrom, input.periodTo, workingDaySet, holidaySet);
  const monthSched = countScheduleStats(input.monthFrom, input.monthTo, workingDaySet, holidaySet);
  const elapsedSched = input.cutoffDate && input.cutoffDate >= input.monthFrom
    ? countScheduleStats(input.monthFrom, input.cutoffDate > input.monthTo ? input.monthTo : input.cutoffDate, workingDaySet, holidaySet)
    : { scheduledWeekdays: 0, effectiveWorkingDays: 0, holidayWorkingDays: 0 };

  const hasSyncedTimeLogs = input.freshness.lastTimeSyncAt !== null;

  // Group entries per user, precomputing WIB day splits in a single O(E) pass.
  const entriesByUser = new Map<string, { entry: DashboardCalcTimeEntry; perDay: Map<string, number> }[]>();
  let unmappedProjectEntriesCount = 0;
  const projectMap = new Map<string, {
    key: string;
    externalProjectId: number | null;
    projectId: string | null;
    projectCode: string;
    projectName: string;
    isMapped: boolean;
    actualSeconds: number;
    estimatedHours: number;
    hasEstimate: boolean;
    taskIds: Set<number>;
    entryIds: Set<number>;
  }>();

  const ensureProjectSlice = (externalProjectId: number | null, projectId: string | null) => {
    const link = externalProjectId !== null
      ? linkByExternalId.get(externalProjectId)
      : projectId
        ? linkByLocalId.get(projectId)
        : undefined;
    const effectiveExtId = externalProjectId ?? link?.external_project_id ?? null;
    const effectiveLocalId = projectId ?? link?.project_id ?? null;
    const key = effectiveExtId !== null ? `ext:${effectiveExtId}` : effectiveLocalId ? `local:${effectiveLocalId}` : "unassigned";
    let slice = projectMap.get(key);
    if (!slice) {
      slice = {
        key,
        externalProjectId: effectiveExtId,
        projectId: effectiveLocalId,
        projectCode: link?.localCode ?? (effectiveExtId !== null ? `#${effectiveExtId}` : "—"),
        projectName: link?.localName ?? link?.external_project_name ?? (effectiveExtId !== null ? `Klaarin Project #${effectiveExtId}` : "Unlinked Project"),
        isMapped: Boolean(link),
        actualSeconds: 0,
        estimatedHours: 0,
        hasEstimate: false,
        taskIds: new Set<number>(),
        entryIds: new Set<number>(),
      };
      projectMap.set(key, slice);
    }
    return slice;
  };

  for (const entry of dedupEntries.values()) {
    if (entry.external_project_id !== null && !linkByExternalId.has(entry.external_project_id)) {
      unmappedProjectEntriesCount += 1;
    }
    if (!entryMatchesProject(entry, parsedProject, linkByExternalId)) continue;

    const perDay = allocateTimeEntrySecondsByJakartaDay(
      {
        startAt: entry.start_at,
        endAt: entry.end_at,
        durationSeconds: entry.duration_seconds,
        isRunning: entry.is_running,
      },
      input.monthFrom < input.periodFrom ? input.monthFrom : input.periodFrom,
      input.monthTo > input.periodTo ? input.monthTo : input.periodTo,
    );
    const list = entriesByUser.get(entry.external_user_id) ?? [];
    list.push({ entry, perDay });
    entriesByUser.set(entry.external_user_id, list);

    // Track project distribution across scoped members for [periodFrom, periodTo]
    if (filteredMembers.some((m) => m.external_user_id === entry.external_user_id)) {
      let periodSecs = 0;
      for (const [day, secs] of perDay.entries()) {
        if (day >= input.periodFrom && day <= input.periodTo) periodSecs += secs;
      }
      if (periodSecs > 0) {
        const slice = ensureProjectSlice(entry.external_project_id, entry.project_id);
        slice.actualSeconds += periodSecs;
        slice.entryIds.add(entry.external_entry_id);
      }
    }
  }

  // Group non-private tasks by assignee for [periodFrom, periodTo].
  const tasksByUser = new Map<string, DashboardCalcTask[]>();
  for (const task of input.tasks) {
    if (!taskMatchesProject(task, parsedProject)) continue;
    const payload = task.payload;
    if (!payload) continue;
    const assignee = payload.assignee as { id?: unknown } | null | undefined;
    const userId = typeof assignee?.id === "string" ? assignee.id : null;
    if (!userId) continue;
    if (!taskOverlapsPeriod(payload, input.periodFrom, input.periodTo, input.mode)) continue;
    const list = tasksByUser.get(userId) ?? [];
    list.push(task);
    tasksByUser.set(userId, list);

    if (filteredMembers.some((m) => m.external_user_id === userId)) {
      const slice = ensureProjectSlice(task.external_project_id, task.project_id);
      slice.taskIds.add(task.external_task_id);
      const hrs = workingHoursPerDay !== null ? extractSyncedTaskHours(payload, workingHoursPerDay) : extractSyncedTaskHours(payload, 0);
      if (hrs !== null) {
        slice.estimatedHours += hrs;
        slice.hasEstimate = true;
      }
    }
  }

  // Aggregate daily logged trend across filteredMembers.
  const periodDays = enumerateDates(input.periodFrom, input.periodTo);
  const dailyTrendMap = new Map<string, { actualSeconds: number; hasFinalizedData: boolean; runningCount: number }>();
  for (const d of periodDays) {
    dailyTrendMap.set(d, { actualSeconds: 0, hasFinalizedData: hasSyncedTimeLogs, runningCount: 0 });
  }

  const memberRows: WorkloadMemberRow[] = filteredMembers.map((member) => {
    const userId = member.external_user_id;
    const userTeamIds = [...(memberTeamsMap.get(userId) ?? [])].sort((a, b) => a - b);
    const userTeamNames = userTeamIds.map((id) => teamMap.get(id)?.name ?? `Team #${id}`);

    const fullSnap = fullMonthSnapByUser.get(userId);
    const periodSnap = exactPeriodSnapByUser.get(userId);
    const memberHoursPerDay =
      (periodSnap && periodSnap.working_hours_per_day > 0 ? Number(periodSnap.working_hours_per_day) : null) ??
      (fullSnap && fullSnap.working_hours_per_day > 0 ? Number(fullSnap.working_hours_per_day) : null) ??
      workingHoursPerDay;

    // 1. Capacity calculations (no double subtraction; unfiltered member capacity is denominator even when project-filtered!)
    let effectivePeriodCapacityHours: number | null = null;
    let unavailableCapacityHours: number | null = null;
    let capacitySource: WorkloadMemberRow["capacitySource"] = "unavailable";

    if (periodSnap) {
      effectivePeriodCapacityHours = Number(periodSnap.total_capacity_hours);
      const gross = memberHoursPerDay !== null ? periodSched.scheduledWeekdays * memberHoursPerDay : Number(periodSnap.total_capacity_hours);
      unavailableCapacityHours = Math.max(0, gross - effectivePeriodCapacityHours);
      capacitySource = "klaarin_native";
    } else if (memberHoursPerDay !== null) {
      // Calendar-derived working hours already excluding persisted holidays & weekends.
      const calHours = periodSched.effectiveWorkingDays * memberHoursPerDay;
      if (input.mode === "monthly" && input.periodFrom === input.monthFrom && input.periodTo === input.monthTo && fullSnap) {
        effectivePeriodCapacityHours = Number(fullSnap.total_capacity_hours);
        const gross = monthSched.scheduledWeekdays * memberHoursPerDay;
        unavailableCapacityHours = Math.max(0, gross - effectivePeriodCapacityHours);
        capacitySource = "klaarin_native";
      } else {
        effectivePeriodCapacityHours = calHours;
        unavailableCapacityHours = periodSched.holidayWorkingDays * memberHoursPerDay;
        capacitySource = "klaarin_calendar";
      }
    }

    let fullMonthCapacityHours: number | null = null;
    if (fullSnap) {
      fullMonthCapacityHours = Number(fullSnap.total_capacity_hours);
    } else if (memberHoursPerDay !== null) {
      fullMonthCapacityHours = monthSched.effectiveWorkingDays * memberHoursPerDay;
    }

    let elapsedMonthCapacityHours: number | null = null;
    if (fullMonthCapacityHours !== null && memberHoursPerDay !== null) {
      const elapsedCal = elapsedSched.effectiveWorkingDays * memberHoursPerDay;
      elapsedMonthCapacityHours = Math.min(elapsedCal, fullMonthCapacityHours);
    } else if (fullMonthCapacityHours !== null && input.cutoffDate === input.monthTo) {
      elapsedMonthCapacityHours = fullMonthCapacityHours;
    }

    const remainingMonthCapacityHours =
      fullMonthCapacityHours !== null && elapsedMonthCapacityHours !== null
        ? Math.max(0, fullMonthCapacityHours - elapsedMonthCapacityHours)
        : null;

    const nativeUnavailableReason = periodSnap?.unavailable_reason ?? (fullSnap && input.periodFrom === input.monthFrom && input.periodTo === input.monthTo ? fullSnap.unavailable_reason : null);
    const unavailableReason: WorkloadMemberRow["unavailableReason"] =
      nativeUnavailableReason === "leave"
        ? "leave"
        : nativeUnavailableReason === "holiday" || (effectivePeriodCapacityHours === 0 && periodSched.holidayWorkingDays > 0 && periodSched.effectiveWorkingDays === 0)
          ? "holiday"
          : effectivePeriodCapacityHours === 0
            ? "zero_capacity"
            : null;

    // 2. Actual logged hours (Asia/Jakarta, deduplicated, finalized only, missing != 0)
    const userEntries = entriesByUser.get(userId) ?? [];
    const timeAvailableForMember =
      hasSyncedTimeLogs &&
      !(periodSnap && !periodSnap.time_data_available && userEntries.length === 0) &&
      !(fullSnap && !fullSnap.time_data_available && userEntries.length === 0);

    let actualPeriodSecs = 0;
    let actualMonthSecs = 0;
    let actualMonthToCutoffSecs = 0;
    let runningTimerCount = 0;

    for (const { entry, perDay } of userEntries) {
      if (entry.is_running) {
        const wibStart = getJakartaDateString(new Date(entry.start_at));
        if (wibStart >= input.periodFrom && wibStart <= input.periodTo) {
          runningTimerCount += 1;
          const bucket = dailyTrendMap.get(wibStart);
          if (bucket) bucket.runningCount += 1;
        }
        continue;
      }
      for (const [day, secs] of perDay.entries()) {
        if (day >= input.periodFrom && day <= input.periodTo) {
          actualPeriodSecs += secs;
          const bucket = dailyTrendMap.get(day);
          if (bucket) bucket.actualSeconds += secs;
        }
        if (day >= input.monthFrom && day <= input.monthTo) {
          actualMonthSecs += secs;
          if (input.cutoffDate && day <= input.cutoffDate) {
            actualMonthToCutoffSecs += secs;
          }
        }
      }
    }

    const actualPeriodHours = timeAvailableForMember ? actualPeriodSecs / 3600 : null;
    const actualMonthHours = timeAvailableForMember ? actualMonthSecs / 3600 : null;
    const actualMonthToCutoffHours = timeAvailableForMember ? actualMonthToCutoffSecs / 3600 : null;

    // 3. Assigned tasks & estimated effort (never summed into actual!)
    const userTasks = tasksByUser.get(userId) ?? [];
    let completedTaskCount = 0;
    let unestimatedTaskCount = 0;
    let estSum = 0;
    let hasEstimate = false;

    for (const t of userTasks) {
      const payload = t.payload!;
      const st = String(payload.status ?? "").toLowerCase();
      if (st === "done" || st === "completed" || st === "live") completedTaskCount += 1;
      const hrs = extractSyncedTaskHours(payload, memberHoursPerDay ?? 0);
      if (hrs !== null) {
        estSum += hrs;
        hasEstimate = true;
      } else {
        unestimatedTaskCount += 1;
      }
    }

    const assignedTaskCount = userTasks.length > 0
      ? userTasks.length
      : !isProjectFiltered && (periodSnap ?? fullSnap)
        ? (periodSnap ?? fullSnap)!.task_count
        : 0;
    const estimatedAssignedHours = userTasks.length > 0 ? (hasEstimate ? estSum : null) : null;

    // 4. Exact FynFlow formulas (unrounded)
    const actualPeriodUtilizationPct =
      effectivePeriodCapacityHours !== null && effectivePeriodCapacityHours > 0 && actualPeriodHours !== null
        ? (actualPeriodHours / effectivePeriodCapacityHours) * 100
        : null;

    const estimatedAllocationPct =
      effectivePeriodCapacityHours !== null && effectivePeriodCapacityHours > 0 && estimatedAssignedHours !== null
        ? (estimatedAssignedHours / effectivePeriodCapacityHours) * 100
        : null;

    const targetBaseline = fullMonthCapacityHours !== null
      ? resolveMonthTargetBaseline({
          monthlyCapacityHours: fullMonthCapacityHours,
          elapsedCapacityHours: elapsedMonthCapacityHours ?? 0,
          actualLoggedHours: actualMonthHours,
          estimatedHours: estimatedAssignedHours,
          targetPct: monthlyTargetPct,
        })
      : {
          targetPct: monthlyTargetPct,
          fullMonthTargetHours: 0,
          monthToDateExpectedHours: 0,
          actualUtilizationPct: null,
          estimatedUtilizationPct: null,
          remainingActualHoursToTarget: null,
        };

    const fullMonthTargetHours = fullMonthCapacityHours !== null ? targetBaseline.fullMonthTargetHours : null;
    const expectedHoursThroughElapsed = elapsedMonthCapacityHours !== null ? targetBaseline.monthToDateExpectedHours : null;
    const fullMonthUtilizationPct = targetBaseline.actualUtilizationPct;
    const monthToDateUtilizationPct =
      elapsedMonthCapacityHours !== null && elapsedMonthCapacityHours > 0 && actualMonthToCutoffHours !== null
        ? (actualMonthToCutoffHours / elapsedMonthCapacityHours) * 100
        : null;
    const remainingHoursToTarget = targetBaseline.remainingActualHoursToTarget;
    const targetAttainmentPct =
      fullMonthTargetHours !== null && fullMonthTargetHours > 0 && actualMonthHours !== null
        ? (actualMonthHours / fullMonthTargetHours) * 100
        : null;

    const progressStatus = resolveMemberProgressStatus({
      unavailableReason,
      effectivePeriodCapacityHours,
      fullMonthCapacityHours,
      elapsedMonthCapacityHours,
      actualPeriodHours,
      actualMonthHours,
      actualMonthToCutoffHours,
      expectedHoursThroughElapsed,
      monthlyTargetPct,
    });

    const nativeSnap = periodSnap ?? fullSnap ?? null;
    const nativeWorkload: NativeMemberWorkloadSummary | null = nativeSnap
      ? {
          taskCount: nativeSnap.task_count,
          todoHours: Number(nativeSnap.todo_hours),
          inProgressHours: Number(nativeSnap.in_progress_hours),
          internalReviewHours: Number(nativeSnap.internal_review_hours),
          clientReviewHours: Number(nativeSnap.client_review_hours),
          completedHours: Number(nativeSnap.completed_hours),
          activeHours: Number(nativeSnap.active_hours),
          remainingHours: Number(nativeSnap.remaining_hours),
          totalCapacityHours: Number(nativeSnap.total_capacity_hours),
          utilizationPercentage: nativeSnap.utilization_percentage,
          unavailableReason: nativeSnap.unavailable_reason,
          timeDataAvailable: nativeSnap.time_data_available,
          retrievedAt: nativeSnap.retrieved_at,
        }
      : null;

    const risks = {
      underallocated: !isProjectFiltered && estimatedAllocationPct !== null && estimatedAllocationPct < underallocatedThresholdPct && effectivePeriodCapacityHours !== null && effectivePeriodCapacityHours > 0,
      overallocated: estimatedAllocationPct !== null && estimatedAllocationPct > 100,
      highActualUtilization: actualPeriodUtilizationPct !== null && actualPeriodUtilizationPct > 100,
      missingEstimates: unestimatedTaskCount > 0,
      missingTimeLogs: actualPeriodHours === null || (assignedTaskCount > 0 && actualPeriodHours === 0),
      behindTargetPace: !isProjectFiltered && progressStatus === "Behind Target Pace",
      insufficientRemainingCapacity:
        !isProjectFiltered &&
        remainingHoursToTarget !== null &&
        remainingMonthCapacityHours !== null &&
        remainingHoursToTarget > remainingMonthCapacityHours + EPSILON &&
        progressStatus !== "Target Achieved" &&
        progressStatus !== "Data Unavailable" &&
        progressStatus !== "Unavailable",
    };

    return {
      externalUserId: userId,
      displayName: member.display_name ?? nativeSnap?.display_name ?? userId,
      workspaceRole: member.workspace_role ?? nativeSnap?.workspace_role ?? null,
      teamIds: userTeamIds,
      teamNames: userTeamNames,
      assignedTaskCount,
      completedTaskCount,
      estimatedAssignedHours,
      unestimatedTaskCount,
      actualPeriodHours,
      actualMonthHours,
      actualMonthToCutoffHours,
      runningTimerCount,
      effectivePeriodCapacityHours,
      fullMonthCapacityHours,
      elapsedMonthCapacityHours,
      remainingMonthCapacityHours,
      unavailableCapacityHours,
      capacitySource,
      unavailableReason,
      actualPeriodUtilizationPct,
      estimatedAllocationPct,
      fullMonthUtilizationPct,
      monthToDateUtilizationPct,
      fullMonthTargetHours,
      expectedHoursThroughElapsed,
      remainingHoursToTarget,
      targetAttainmentPct,
      progressStatus,
      risks,
      nativeWorkload,
      lastSyncedAt: member.last_synced_at,
    };
  });

  // Weighted team totals (NEVER average individual percentages!).
  let periodCapSum = 0;
  let periodCapCount = 0;
  let fullMonthCapSum = 0;
  let fullMonthCapCount = 0;
  let elapsedCapSum = 0;
  let actualPeriodSum = 0;
  let actualPeriodCount = 0;
  let actualMonthSum = 0;
  let actualMonthCount = 0;
  let weightedActualPeriodNum = 0;
  let weightedActualPeriodDenom = 0;
  let weightedMonthNum = 0;
  let weightedMonthDenom = 0;
  let weightedMtdNum = 0;
  let weightedMtdDenom = 0;
  let estSum = 0;
  let estCount = 0;
  let totalUnestimated = 0;
  let totalRunning = 0;

  let targetAchievedCount = 0;
  let onTrackCount = 0;
  let behindTargetCount = 0;
  let noLoggedActivityCount = 0;
  let dataUnavailableCount = 0;
  let unavailableCount = 0;
  let missingTimeLogCount = 0;

  for (const row of memberRows) {
    if (row.effectivePeriodCapacityHours !== null) {
      periodCapSum += row.effectivePeriodCapacityHours;
      periodCapCount += 1;
    }
    if (row.fullMonthCapacityHours !== null) {
      fullMonthCapSum += row.fullMonthCapacityHours;
      fullMonthCapCount += 1;
    }
    if (row.elapsedMonthCapacityHours !== null) {
      elapsedCapSum += row.elapsedMonthCapacityHours;
    }
    if (row.actualPeriodHours !== null) {
      actualPeriodSum += row.actualPeriodHours;
      actualPeriodCount += 1;
    }
    if (row.actualMonthHours !== null) {
      actualMonthSum += row.actualMonthHours;
      actualMonthCount += 1;
    }
    if (row.actualPeriodHours !== null && row.effectivePeriodCapacityHours !== null && row.effectivePeriodCapacityHours > 0) {
      weightedActualPeriodNum += row.actualPeriodHours;
      weightedActualPeriodDenom += row.effectivePeriodCapacityHours;
    }
    if (row.actualMonthHours !== null && row.fullMonthCapacityHours !== null && row.fullMonthCapacityHours > 0) {
      weightedMonthNum += row.actualMonthHours;
      weightedMonthDenom += row.fullMonthCapacityHours;
    }
    if (row.actualMonthToCutoffHours !== null && row.elapsedMonthCapacityHours !== null && row.elapsedMonthCapacityHours > 0) {
      weightedMtdNum += row.actualMonthToCutoffHours;
      weightedMtdDenom += row.elapsedMonthCapacityHours;
    }
    if (row.estimatedAssignedHours !== null) {
      estSum += row.estimatedAssignedHours;
      estCount += 1;
    }
    totalUnestimated += row.unestimatedTaskCount;
    totalRunning += row.runningTimerCount;
    if (row.risks.missingTimeLogs) missingTimeLogCount += 1;

    switch (row.progressStatus) {
      case "Target Achieved": targetAchievedCount += 1; break;
      case "On Track": onTrackCount += 1; break;
      case "Behind Target Pace": behindTargetCount += 1; break;
      case "No Logged Activity": noLoggedActivityCount += 1; break;
      case "Data Unavailable": dataUnavailableCount += 1; break;
      case "Unavailable": unavailableCount += 1; break;
    }
  }

  const eligibleMembersCount = actualPeriodCount;
  const dataCoveragePct =
    memberRows.length > 0 ? (eligibleMembersCount / memberRows.length) * 100 : 0;

  const summary: WorkloadDashboardSummary = {
    totalMembers: memberRows.length,
    eligibleMembersCount,
    totalEffectiveCapacityHours: periodCapCount > 0 ? periodCapSum : null,
    totalFullMonthCapacityHours: fullMonthCapCount > 0 ? fullMonthCapSum : null,
    totalElapsedCapacityHours: fullMonthCapCount > 0 ? elapsedCapSum : null,
    totalActualPeriodHours: actualPeriodCount > 0 ? actualPeriodSum : null,
    totalActualMonthHours: actualMonthCount > 0 ? actualMonthSum : null,
    totalEstimatedAssignedHours: estCount > 0 ? estSum : null,
    teamActualUtilizationPct: weightedActualPeriodDenom > 0 ? (weightedActualPeriodNum / weightedActualPeriodDenom) * 100 : null,
    teamMonthUtilizationPct: weightedMonthDenom > 0 ? (weightedMonthNum / weightedMonthDenom) * 100 : null,
    teamMonthToDateUtilizationPct: weightedMtdDenom > 0 ? (weightedMtdNum / weightedMtdDenom) * 100 : null,
    targetAchievedCount,
    onTrackCount,
    behindTargetCount,
    noLoggedActivityCount,
    dataUnavailableCount,
    unavailableCount,
    missingTimeLogCount,
    unestimatedTaskCount: totalUnestimated,
    runningTimerCount: totalRunning,
    dataCoveragePct,
  };

  // Daily trend points across period.
  const activeCapMemberCount = memberRows.filter((r) => r.unavailableReason === null).length;
  const dailyTrend: DailyWorkloadTrendPoint[] = periodDays.map((day) => {
    const isWeekend = !workingDaySet.has(getDayOfWeekUtc(day));
    const isHoliday = holidaySet.has(day);
    const bucket = dailyTrendMap.get(day)!;
    const cap =
      workingHoursPerDay !== null
        ? isWeekend || isHoliday
          ? 0
          : workingHoursPerDay * activeCapMemberCount
        : null;
    return {
      date: day,
      label: day.slice(5),
      actualHours: actualPeriodCount > 0 ? bucket.actualSeconds / 3600 : null,
      runningTimerCount: bucket.runningCount,
      capacityHours: cap,
      targetPaceHours: cap !== null ? cap * (monthlyTargetPct / 100) : null,
      isHoliday,
      isWeekend,
    };
  });

  // Project distribution across filtered members.
  const projectDistribution: ProjectDistributionSlice[] = [...projectMap.values()]
    .map((slice) => ({
      projectKey: slice.key,
      externalProjectId: slice.externalProjectId,
      projectId: slice.projectId,
      projectCode: slice.projectCode,
      projectName: slice.projectName,
      isMapped: slice.isMapped,
      actualHours: slice.actualSeconds / 3600,
      estimatedHours: slice.hasEstimate ? slice.estimatedHours : null,
      taskCount: slice.taskIds.size,
      entryCount: slice.entryIds.size,
    }))
    .sort((a, b) => b.actualHours - a.actualHours);

  // Stale & coverage warnings.
  const nowMs = input.freshness.referenceNowMs ?? Date.now();
  const latestSyncIso = input.freshness.lastTimeSyncAt ?? input.freshness.lastWorkloadSyncAt ?? input.freshness.lastTeamSyncAt;
  const ageHours = latestSyncIso ? (nowMs - Date.parse(latestSyncIso)) / 3_600_000 : null;
  const isStale = ageHours !== null && ageHours > 24;
  const staleReason = !input.freshness.lastTeamSyncAt
    ? "Team directory has not been synchronized yet."
    : !hasSyncedTimeLogs
      ? "Time report logs have not been synchronized yet; actual hours cannot be verified."
      : isStale
        ? `Last synchronized data is more than 24 hours old (${Math.floor(ageHours!)}h ago).`
        : null;

  const coverageNotice = isProjectFiltered
    ? "Project-filtered view compares selected project hours against total member capacity. Full monthly target attainment requires unfiltered workspace scope."
    : unmappedProjectEntriesCount > 0
      ? `${unmappedProjectEntriesCount} synchronized time entries belong to Klaarin projects without FynFlow Master Timeline mappings (included in actual hours and utilization).`
      : dataUnavailableCount > 0
        ? `${dataUnavailableCount} of ${memberRows.length} members lack complete time-report availability for this period.`
        : null;

  // Options for dropdowns (all synced teams, scope members, discovered projects).
  const projectOptionMap = new Map<string, { key: string; label: string; externalProjectId: number | null; projectId: string | null; isMapped: boolean }>();
  for (const l of input.projectLinks) {
    const key = `ext:${l.external_project_id}`;
    projectOptionMap.set(key, {
      key,
      label: l.localName ?? l.external_project_name,
      externalProjectId: l.external_project_id,
      projectId: l.project_id,
      isMapped: true,
    });
  }
  for (const slice of projectDistribution) {
    if (slice.projectKey !== "unassigned" && !projectOptionMap.has(slice.projectKey)) {
      projectOptionMap.set(slice.projectKey, {
        key: slice.projectKey,
        label: slice.projectName,
        externalProjectId: slice.externalProjectId,
        projectId: slice.projectId,
        isMapped: slice.isMapped,
      });
    }
  }

  // Optional single-member drilldown built on demand without exposing private tasks.
  let drilldown: MemberWorkloadDrilldown | null = null;
  if (input.drilldownMemberId) {
    const row = memberRows.find((r) => r.externalUserId === input.drilldownMemberId);
    if (row) {
      const mEntries = entriesByUser.get(row.externalUserId) ?? [];
      const memberDaily = new Map<string, { actualSeconds: number; runningCount: number }>();
      const memberProj = new Map<string, { actualSeconds: number; estimatedHours: number; hasEstimate: boolean; taskIds: Set<number>; entryIds: Set<number> }>();
      const taskHoursMap = new Map<number, number>();

      for (const { entry, perDay } of mEntries) {
        const key = entry.external_project_id !== null ? `ext:${entry.external_project_id}` : entry.project_id ? `local:${entry.project_id}` : "unassigned";
        if (entry.is_running) {
          const wib = getJakartaDateString(new Date(entry.start_at));
          if (wib >= input.periodFrom && wib <= input.periodTo) {
            const cur = memberDaily.get(wib) ?? { actualSeconds: 0, runningCount: 0 };
            cur.runningCount += 1;
            memberDaily.set(wib, cur);
          }
          continue;
        }
        let secsInPeriod = 0;
        for (const [day, secs] of perDay.entries()) {
          if (day >= input.periodFrom && day <= input.periodTo) {
            secsInPeriod += secs;
            const cur = memberDaily.get(day) ?? { actualSeconds: 0, runningCount: 0 };
            cur.actualSeconds += secs;
            memberDaily.set(day, cur);
          }
        }
        if (secsInPeriod > 0) {
          taskHoursMap.set(entry.external_task_id, (taskHoursMap.get(entry.external_task_id) ?? 0) + secsInPeriod);
          const curP = memberProj.get(key) ?? { actualSeconds: 0, estimatedHours: 0, hasEstimate: false, taskIds: new Set(), entryIds: new Set() };
          curP.actualSeconds += secsInPeriod;
          curP.entryIds.add(entry.external_entry_id);
          memberProj.set(key, curP);
        }
      }

      const memberHourPerDay =
        (fullMonthSnapByUser.get(row.externalUserId)?.working_hours_per_day ?? workingHoursPerDay ?? 0);
      const userTasks = tasksByUser.get(row.externalUserId) ?? [];
      const drillTasks: DrilldownTaskBreakdown[] = userTasks.slice(0, 100).map((t) => {
        const p = t.payload!;
        const link = linkByExternalId.get(t.external_project_id);
        const key = `ext:${t.external_project_id}`;
        const hrs = extractSyncedTaskHours(p, memberHourPerDay);
        const curP = memberProj.get(key) ?? { actualSeconds: 0, estimatedHours: 0, hasEstimate: false, taskIds: new Set(), entryIds: new Set() };
        curP.taskIds.add(t.external_task_id);
        if (hrs !== null) {
          curP.estimatedHours += hrs;
          curP.hasEstimate = true;
        }
        memberProj.set(key, curP);

        const taskSecs = taskHoursMap.get(t.external_task_id);
        const rawUrl = typeof p.url === "string" && p.url.startsWith("https://klaarin.com") ? p.url : null;
        return {
          externalTaskId: t.external_task_id,
          externalProjectId: t.external_project_id,
          projectName: link?.localName ?? link?.external_project_name ?? `Project #${t.external_project_id}`,
          name: String(p.name ?? `Task #${t.external_task_id}`),
          status: String(p.status ?? "unknown"),
          archived: Boolean(p.archived),
          url: rawUrl,
          startDate: typeof p.startDate === "string" ? p.startDate.slice(0, 10) : null,
          deadline: typeof p.deadline === "string" ? p.deadline.slice(0, 10) : null,
          estimatedHours: hrs,
          actualHoursInPeriod: row.actualPeriodHours !== null ? (taskSecs !== undefined ? taskSecs / 3600 : 0) : null,
          isPrivate: false,
        };
      });

      const memberProjBreakdown: ProjectDistributionSlice[] = [...memberProj.entries()].map(([key, agg]) => {
        const base = projectMap.get(key);
        const extId = key.startsWith("ext:") ? Number(key.slice(4)) : base?.externalProjectId ?? null;
        const link = extId !== null ? linkByExternalId.get(extId) : undefined;
        return {
          projectKey: key,
          externalProjectId: extId,
          projectId: base?.projectId ?? link?.project_id ?? null,
          projectCode: base?.projectCode ?? link?.localCode ?? (extId !== null ? `#${extId}` : "—"),
          projectName: base?.projectName ?? link?.localName ?? link?.external_project_name ?? (extId !== null ? `Klaarin Project #${extId}` : "Unlinked Project"),
          isMapped: Boolean(link),
          actualHours: agg.actualSeconds / 3600,
          estimatedHours: agg.hasEstimate ? agg.estimatedHours : null,
          taskCount: agg.taskIds.size,
          entryCount: agg.entryIds.size,
        };
      }).sort((a, b) => b.actualHours - a.actualHours);

      drilldown = {
        member: row,
        dailyHours: periodDays.map((day) => {
          const isWeekend = !workingDaySet.has(getDayOfWeekUtc(day));
          const isHoliday = holidaySet.has(day);
          const bucket = memberDaily.get(day);
          const cap =
            memberHourPerDay > 0
              ? isWeekend || isHoliday || row.unavailableReason === "leave"
                ? 0
                : memberHourPerDay
              : null;
          return {
            date: day,
            actualHours: row.actualPeriodHours !== null ? (bucket ? bucket.actualSeconds / 3600 : 0) : null,
            runningTimerCount: bucket?.runningCount ?? 0,
            capacityHours: cap,
            isHoliday,
            isWeekend,
          };
        }),
        projectBreakdown: memberProjBreakdown,
        tasks: drillTasks,
        privateTaskCount: 0,
      };
    }
  }

  return {
    period: {
      mode: input.mode,
      from: input.periodFrom,
      to: input.periodTo,
      monthFrom: input.monthFrom,
      monthTo: input.monthTo,
      cutoffDate: input.cutoffDate,
      weekBucket: input.weekBucket,
      label: input.periodLabel,
      weekBoundaryNote:
        input.mode === "weekly"
          ? "FynFlow reporting weeks use W1 (1–7), W2 (8–14), W3 (15–21), W4 (22–end) in Asia/Jakarta. Native Klaarin workload snapshots follow calendar-month/day spans and are not mixed into W1–W4 bucket actuals."
          : null,
    },
    filters: {
      teamId: input.teamIdFilter,
      memberId: input.memberIdFilter,
      project: input.projectFilter,
      projectLabel: isProjectFiltered ? (projectOptionMap.get(input.projectFilter)?.label ?? input.projectFilter) : null,
      isProjectFiltered,
    },
    targetConfig: {
      monthlyTargetPct,
      underallocatedThresholdPct,
      workingHoursPerDay,
      workingDaysPerMonth: referenceSnap ? referenceSnap.working_days_per_month : null,
      totalMonthlyHours: referenceSnap ? Number(referenceSnap.total_monthly_hours) : null,
    },
    freshness: {
      klaarinConnected: input.klaarinConnected,
      hasSyncedTeams: input.teams.length > 0,
      lastTeamSyncAt: input.freshness.lastTeamSyncAt,
      lastTimeSyncAt: input.freshness.lastTimeSyncAt,
      lastWorkloadSyncAt: input.freshness.lastWorkloadSyncAt,
      lastCalendarSyncAt: input.freshness.lastCalendarSyncAt,
      isStale,
      staleReason,
      unmappedProjectEntriesCount,
      coverageNotice,
    },
    options: {
      teams: input.teams.map((t) => ({
        id: t.external_team_id,
        name: t.name,
        parentId: t.parent_team_id,
        isSelected: t.is_selected,
      })),
      members: scopeMembers.map((m) => ({
        id: m.external_user_id,
        name: m.display_name ?? m.external_user_id,
      })),
      projects: [...projectOptionMap.values()],
      holidays: input.holidays.map((h) => ({ date: h.holiday_date, name: h.name })),
    },
    summary,
    members: memberRows,
    dailyTrend,
    projectDistribution,
    drilldown,
  };
}

/** Resolves period bounds & cutoff in Asia/Jakarta for Daily, FynFlow Weekly (W1..W4), Monthly, and Custom views. */
export function resolveWorkloadPeriodBounds(params: {
  mode: WorkloadViewMode;
  from?: string;
  to?: string;
  week?: number;
  cutoff?: string;
  referenceTodayWib?: string;
}): {
  mode: WorkloadViewMode;
  periodFrom: string;
  periodTo: string;
  monthFrom: string;
  monthTo: string;
  cutoffDate: string | null;
  weekBucket: number | null;
  periodLabel: string;
} {
  const todayWib = params.referenceTodayWib ?? getJakartaDateString();
  const anchor = params.from ?? todayWib;
  const year = Number(anchor.slice(0, 4));
  const month = Number(anchor.slice(5, 7));
  const daysInMonth = getDaysInMonth(year, month);
  const monthFrom = toIsoDate(year, month, 1);
  const monthTo = toIsoDate(year, month, daysInMonth);

  let periodFrom = anchor;
  let periodTo = params.to ?? anchor;
  let weekBucket: number | null = null;
  let periodLabel = anchor;

  if (params.mode === "daily") {
    periodFrom = anchor;
    periodTo = anchor;
    periodLabel = anchor;
  } else if (params.mode === "weekly") {
    const dayOfMonth = Number(anchor.slice(8, 10));
    const bucket = params.week ?? (dayOfMonth <= 7 ? 1 : dayOfMonth <= 14 ? 2 : dayOfMonth <= 21 ? 3 : 4);
    weekBucket = bucket;
    const startDay = bucket === 1 ? 1 : bucket === 2 ? 8 : bucket === 3 ? 15 : 22;
    const endDay = bucket === 1 ? 7 : bucket === 2 ? 14 : bucket === 3 ? 21 : daysInMonth;
    periodFrom = `${year}-${pad2(month)}-${pad2(startDay)}`;
    periodTo = `${year}-${pad2(month)}-${pad2(endDay)}`;
    periodLabel = `W${bucket} (${periodFrom} to ${periodTo})`;
  } else if (params.mode === "monthly") {
    periodFrom = monthFrom;
    periodTo = monthTo;
    periodLabel = `${year}-${pad2(month)}`;
  } else {
    periodFrom = params.from ?? monthFrom;
    periodTo = params.to ?? monthTo;
    if (periodTo < periodFrom) periodTo = periodFrom;
    periodLabel = `${periodFrom} to ${periodTo}`;
  }

  let cutoffDate: string | null;
  if (params.cutoff) {
    cutoffDate = params.cutoff > monthTo ? monthTo : params.cutoff < monthFrom ? null : params.cutoff;
  } else if (todayWib < monthFrom) {
    cutoffDate = null;
  } else if (todayWib > monthTo) {
    cutoffDate = monthTo;
  } else {
    cutoffDate = todayWib;
  }

  return {
    mode: params.mode,
    periodFrom,
    periodTo,
    monthFrom,
    monthTo,
    cutoffDate,
    weekBucket,
    periodLabel,
  };
}
