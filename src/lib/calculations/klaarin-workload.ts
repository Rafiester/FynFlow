import { DEFAULT_WEEK_BUCKETS, JAKARTA_TIMEZONE, getDaysInMonth, getWeekBucketBounds, pad2, toIsoDate } from "@/lib/utils/date";
import type { WeekBucketNumber } from "@/types/domain";
import type { KlaarinNormalizedTimeEntry, KlaarinTeamRecord } from "@/features/klaarin/workload-model";

export const MONTHLY_WORKLOAD_TARGET_PCT = 70;

const wibDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: JAKARTA_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function getJakartaDateString(date: Date = new Date()): string {
  return wibDateFormatter.format(date);
}

export function getCurrentJakartaMonthBounds(reference: Date = new Date()): { periodFrom: string; periodTo: string } {
  const today = getJakartaDateString(reference);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return {
    periodFrom: toIsoDate(year, month, 1),
    periodTo: toIsoDate(year, month, getDaysInMonth(year, month)),
  };
}

/** Converts an Asia/Jakarta inclusive YYYY-MM-DD range to exact UTC ISO timestamps for MCP time filters. */
export function toJakartaUtcRange(periodFrom: string, periodTo: string): { startIso: string; endIso: string } {
  return {
    startIso: new Date(`${periodFrom}T00:00:00+07:00`).toISOString(),
    endIso: new Date(`${periodTo}T23:59:59.999+07:00`).toISOString(),
  };
}

/** Splits a multi-day date range into bounded WIB calendar windows to stay safely under Klaarin row/response limits. */
export function splitJakartaDateRange(periodFrom: string, periodTo: string, maxDaysPerChunk = 7): { from: string; to: string }[] {
  const chunks: { from: string; to: string }[] = [];
  let cursor = new Date(`${periodFrom}T00:00:00Z`);
  const end = new Date(`${periodTo}T00:00:00Z`);

  while (cursor <= end) {
    const chunkEnd = new Date(cursor);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + maxDaysPerChunk - 1);
    const actualEnd = chunkEnd <= end ? chunkEnd : end;
    chunks.push({
      from: cursor.toISOString().slice(0, 10),
      to: actualEnd.toISOString().slice(0, 10),
    });
    cursor = new Date(actualEnd);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return chunks;
}

/** Resolves selected root teams plus all nested descendant teams within the same workspace. */
export function resolveDescendantTeamIds(teams: Pick<KlaarinTeamRecord, "external_team_id" | "parent_team_id">[], rootIds: number[]): number[] {
  const childrenByParent = new Map<number, number[]>();
  const validIds = new Set<number>();
  for (const team of teams) {
    validIds.add(team.external_team_id);
    if (team.parent_team_id !== null) {
      const list = childrenByParent.get(team.parent_team_id) ?? [];
      list.push(team.external_team_id);
      childrenByParent.set(team.parent_team_id, list);
    }
  }

  const visited = new Set<number>();
  const queue = rootIds.filter((id) => validIds.has(id));
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const childId of childrenByParent.get(current) ?? []) {
      if (!visited.has(childId)) queue.push(childId);
    }
  }
  return [...visited].sort((a, b) => a - b);
}

/**
 * Allocates a finalized time entry across Asia/Jakarta calendar days when it crosses midnight.
 * Running timers or entries missing explicit numeric duration return an empty map (never coerced to 0).
 */
export function allocateTimeEntrySecondsByJakartaDay(
  entry: Pick<KlaarinNormalizedTimeEntry, "startAt" | "endAt" | "durationSeconds" | "isRunning">,
  periodFrom?: string,
  periodTo?: string,
): Map<string, number> {
  const perDay = new Map<string, number>();
  if (entry.isRunning || entry.durationSeconds === null || entry.durationSeconds < 0) return perDay;

  const startMs = Date.parse(entry.startAt);
  if (Number.isNaN(startMs)) return perDay;

  if (!entry.endAt) {
    const wibDay = getJakartaDateString(new Date(startMs));
    if ((!periodFrom || wibDay >= periodFrom) && (!periodTo || wibDay <= periodTo)) {
      perDay.set(wibDay, entry.durationSeconds);
    }
    return perDay;
  }

  const endMs = Date.parse(entry.endAt);
  if (Number.isNaN(endMs) || endMs <= startMs) {
    const wibDay = getJakartaDateString(new Date(startMs));
    if ((!periodFrom || wibDay >= periodFrom) && (!periodTo || wibDay <= periodTo)) {
      perDay.set(wibDay, entry.durationSeconds);
    }
    return perDay;
  }

  const startWib = getJakartaDateString(new Date(startMs));
  const endWib = getJakartaDateString(new Date(endMs - 1));

  if (startWib === endWib) {
    if ((!periodFrom || startWib >= periodFrom) && (!periodTo || startWib <= periodTo)) {
      perDay.set(startWib, entry.durationSeconds);
    }
    return perDay;
  }

  const totalSpanMs = endMs - startMs;
  const dayCursor = new Date(`${startWib}T00:00:00Z`);
  const lastDay = new Date(`${endWib}T00:00:00Z`);
  let assignedSeconds = 0;

  while (dayCursor <= lastDay) {
    const dayStr = dayCursor.toISOString().slice(0, 10);
    const dayStartMs = Date.parse(`${dayStr}T00:00:00+07:00`);
    const dayEndMs = dayStartMs + 86_400_000;
    const overlapMs = Math.max(0, Math.min(endMs, dayEndMs) - Math.max(startMs, dayStartMs));
    const isLast = dayStr === endWib;
    const portion = isLast
      ? Math.max(0, entry.durationSeconds - assignedSeconds)
      : Math.round((entry.durationSeconds * overlapMs) / totalSpanMs);
    assignedSeconds += portion;

    if (portion > 0 && (!periodFrom || dayStr >= periodFrom) && (!periodTo || dayStr <= periodTo)) {
      perDay.set(dayStr, portion);
    }
    dayCursor.setUTCDate(dayCursor.getUTCDate() + 1);
  }

  return perDay;
}

export interface PeriodTimeAggregation {
  totalFinalizedSeconds: number | null;
  runningTimerCount: number;
  dailySeconds: Map<string, number>;
  weeklySeconds: Record<WeekBucketNumber, number>;
}

/** Aggregates finalized time logs for a reporting month/period while preserving null when no finalized entries exist. */
export function aggregatePeriodTimeEntries(
  entries: Pick<KlaarinNormalizedTimeEntry, "startAt" | "endAt" | "durationSeconds" | "isRunning">[],
  year: number,
  month: number,
  periodFrom?: string,
  periodTo?: string,
): PeriodTimeAggregation {
  const from = periodFrom ?? toIsoDate(year, month, 1);
  const to = periodTo ?? toIsoDate(year, month, getDaysInMonth(year, month));
  const dailySeconds = new Map<string, number>();
  const weeklySeconds: Record<WeekBucketNumber, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const weekBounds = DEFAULT_WEEK_BUCKETS.map((bucket) =>
    getWeekBucketBounds(year, month, bucket.week),
  );

  let runningTimerCount = 0;
  let finalizedCount = 0;
  let totalFinalizedSeconds = 0;

  for (const entry of entries) {
    if (entry.isRunning) {
      runningTimerCount += 1;
      continue;
    }
    if (entry.durationSeconds === null) continue;

    const perDay = allocateTimeEntrySecondsByJakartaDay(entry, from, to);
    if (perDay.size === 0) continue;

    finalizedCount += 1;
    for (const [day, seconds] of perDay.entries()) {
      totalFinalizedSeconds += seconds;
      dailySeconds.set(day, (dailySeconds.get(day) ?? 0) + seconds);
      for (const bounds of weekBounds) {
        if (day >= bounds.startDate && day <= bounds.endDate) {
          weeklySeconds[bounds.week] += seconds;
          break;
        }
      }
    }
  }

  return {
    totalFinalizedSeconds: finalizedCount > 0 ? totalFinalizedSeconds : null,
    runningTimerCount,
    dailySeconds,
    weeklySeconds,
  };
}

export function resolveMonthTargetBaseline(params: {
  monthlyCapacityHours: number;
  elapsedCapacityHours: number;
  actualLoggedHours: number | null;
  estimatedHours: number | null;
  targetPct?: number;
}) {
  const targetPct = params.targetPct ?? MONTHLY_WORKLOAD_TARGET_PCT;
  const fullMonthTargetHours = (params.monthlyCapacityHours * targetPct) / 100;
  const monthToDateExpectedHours = (params.elapsedCapacityHours * targetPct) / 100;
  const actualUtilizationPct =
    params.actualLoggedHours !== null && params.monthlyCapacityHours > 0
      ? (params.actualLoggedHours / params.monthlyCapacityHours) * 100
      : null;
  const estimatedUtilizationPct =
    params.estimatedHours !== null && params.monthlyCapacityHours > 0
      ? (params.estimatedHours / params.monthlyCapacityHours) * 100
      : null;
  const remainingActualHoursToTarget =
    params.actualLoggedHours !== null
      ? Math.max(0, fullMonthTargetHours - params.actualLoggedHours)
      : null;

  return {
    targetPct,
    fullMonthTargetHours,
    monthToDateExpectedHours,
    actualUtilizationPct,
    estimatedUtilizationPct,
    remainingActualHoursToTarget,
  };
}

export function extractSyncedTaskHours(
  payload: Record<string, unknown> | null,
  workingHoursPerDay: number,
): number | null {
  if (!payload) return null;
  const hasDays = payload.customEstimatedDays !== null && payload.customEstimatedDays !== undefined;
  const hasHours = payload.customEstimatedHours !== null && payload.customEstimatedHours !== undefined;
  const hasMinutes = payload.customEstimatedMinutes !== null && payload.customEstimatedMinutes !== undefined;
  if (!hasDays && !hasHours && !hasMinutes) return null;
  const days = hasDays ? Number(payload.customEstimatedDays) : 0;
  const hours = hasHours ? Number(payload.customEstimatedHours) : 0;
  const minutes = hasMinutes ? Number(payload.customEstimatedMinutes) : 0;
  if (hasDays && Number.isFinite(days) && days > 0 && workingHoursPerDay <= 0) return null;
  return (Number.isFinite(days) ? days * workingHoursPerDay : 0) +
    (Number.isFinite(hours) ? hours : 0) +
    (Number.isFinite(minutes) ? minutes / 60 : 0);
}

export function formatIsoMonthStartEnd(yearMonth: string): { periodFrom: string; periodTo: string } {
  const [y, m] = yearMonth.split("-").map(Number);
  const year = y && y >= 2000 ? y : 2026;
  const month = m && m >= 1 && m <= 12 ? m : 12;
  return {
    periodFrom: `${year}-${pad2(month)}-01`,
    periodTo: `${year}-${pad2(month)}-${pad2(getDaysInMonth(year, month))}`,
  };
}
