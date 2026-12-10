import { z } from "zod";
import { klaarinId } from "./task-model";
import type { KlaarinErrorCode } from "./connection-model";

const calendarDate = z.string().date();
const externalUserId = z.string().min(1).max(200);
const optionalTimestamp = z.string().trim().max(100).refine(
  (value) => value === "" || /^\d{4}-\d{2}-\d{2}(?:[T\s]\S+)?$/.test(value),
).transform((value) => (value === "" ? null : value)).nullish().transform((value) => value ?? null);

const timestamp = z.string().trim().min(1).max(100).refine(
  (value) => !Number.isNaN(Date.parse(value)),
);

export const teamSummarySchema = z.object({
  id: klaarinId,
  name: z.string().min(1).max(200),
  parentId: klaarinId.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const listTeamsResponseSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  data: z.object({
    items: z.array(teamSummarySchema).max(100),
  }),
});

export const getTeamResponseSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  data: teamSummarySchema.extend({
    members: z.array(z.object({
      userId: externalUserId,
      role: z.string().max(100),
      joinedAt: timestamp,
    })).max(100),
  }),
});

export const dashboardTeamOptionsResponseSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  data: z.object({
    teams: z.array(z.object({
      id: klaarinId,
      name: z.string().min(1).max(200),
    })).max(10_000),
  }).passthrough(),
});

export const dashboardTeamMembersResponseSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  data: z.object({
    users: z.array(z.object({
      id: externalUserId,
      name: z.string().max(250).nullable(),
    })).max(10_000),
  }),
});

export const dashboardWorkloadItemSchema = z.object({
  userId: externalUserId,
  userName: z.string().max(250).nullable(),
  role: z.string().max(100),
  taskCount: z.number().int().nonnegative(),
  todoHours: z.number().nonnegative(),
  inProgressHours: z.number().nonnegative(),
  internalReviewHours: z.number().nonnegative(),
  clientReviewHours: z.number().nonnegative(),
  completedHours: z.number().nonnegative(),
  activeHours: z.number().nonnegative(),
  remainingHours: z.number().nonnegative(),
  totalCapacity: z.number().nonnegative(),
  utilizationPercentage: z.number().int().nonnegative(),
  unavailableReason: z.enum(["leave", "holiday"]).nullable(),
  todoCount: z.number().int().nonnegative(),
  inProgressCount: z.number().int().nonnegative(),
  internalReviewCount: z.number().int().nonnegative(),
  clientReviewCount: z.number().int().nonnegative(),
  completedCount: z.number().int().nonnegative(),
});

export const dashboardWorkloadResponseSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  data: z.object({
    workloads: z.array(dashboardWorkloadItemSchema).max(100),
    settings: z.object({
      workingHoursPerDay: z.number().nonnegative(),
      workingDaysPerMonth: z.number().int().nonnegative(),
      totalMonthlyHours: z.number().nonnegative(),
      mode: z.enum(["daily", "monthly"]),
    }),
    timeDataAvailable: z.boolean(),
  }),
});

export const workloadReportResponseSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  data: z.object({
    from: calendarDate,
    to: calendarDate,
    timeDataAvailable: z.boolean(),
    items: z.array(z.object({
      userId: externalUserId,
      taskCount: z.number().int().nonnegative(),
      totalHours: z.number().nonnegative(),
      capacityHours: z.number().nonnegative(),
      percentage: z.number().int().nonnegative(),
      unavailableReason: z.enum(["leave", "holiday"]).nullable(),
    })).max(100),
  }),
});

// Defensive normalizer for `list_time_report_entries` where docs specify `{ workspaceId, data: {} }`.
// Strips description / adminComment and preserves duration=null without inventing 0.
const rawTimeReportEntrySchema = z.object({
  id: klaarinId,
  userId: externalUserId.optional(),
  user_id: externalUserId.optional(),
  user: z.object({ id: externalUserId }).optional(),
  taskId: klaarinId.optional(),
  task_id: klaarinId.optional(),
  task: z.object({ id: klaarinId, projectId: klaarinId.nullish(), isArchived: z.boolean().optional(), archived: z.boolean().optional() }).optional(),
  projectId: klaarinId.nullish(),
  project_id: klaarinId.nullish(),
  startTime: timestamp.optional(),
  start_time: timestamp.optional(),
  startAt: timestamp.optional(),
  endTime: optionalTimestamp,
  end_time: optionalTimestamp,
  endAt: optionalTimestamp,
  durationSeconds: z.number().int().nonnegative().nullable().optional(),
  duration: z.number().int().nonnegative().nullable().optional(),
  isRunning: z.boolean().optional(),
  archived: z.boolean().optional(),
  taskArchived: z.boolean().optional(),
}).passthrough();

export const normalizedTimeReportEntrySchema = rawTimeReportEntrySchema.transform((raw, ctx) => {
  const userId = raw.userId ?? raw.user_id ?? raw.user?.id;
  const taskId = raw.taskId ?? raw.task_id ?? raw.task?.id;
  const projectId = raw.projectId ?? raw.project_id ?? raw.task?.projectId ?? null;
  const startAt = raw.startTime ?? raw.start_time ?? raw.startAt;
  const endAt = raw.endTime ?? raw.end_time ?? raw.endAt ?? null;

  if (!userId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["userId"], message: "Missing userId" });
    return z.NEVER;
  }
  if (!taskId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["taskId"], message: "Missing taskId" });
    return z.NEVER;
  }
  if (!startAt) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["startTime"], message: "Missing startTime" });
    return z.NEVER;
  }

  // Per Klaarin MCP schemas (`list_time_entries.duration` and `get_time_report.durationSeconds`),
  // durations are reported in integer seconds. Never coerce missing duration to 0.
  const isRunning = raw.isRunning ?? endAt === null;
  const rawDuration = raw.durationSeconds !== undefined ? raw.durationSeconds : raw.duration;
  const durationSeconds = rawDuration === undefined ? null : rawDuration;

  return {
    id: raw.id,
    userId,
    taskId,
    projectId: projectId ?? null,
    startAt: new Date(startAt).toISOString(),
    endAt: endAt ? new Date(endAt).toISOString() : null,
    durationSeconds,
    isRunning,
    taskIsArchived: Boolean(raw.taskIsArchived ?? raw.archived ?? raw.task?.isArchived ?? raw.task?.archived),
  };
});

export const listTimeReportEntriesEnvelopeSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  data: z.union([
    z.array(normalizedTimeReportEntrySchema).max(10_000).transform((items) => ({ items, truncated: items.length >= 10_000 })),
    z.object({
      items: z.array(normalizedTimeReportEntrySchema).max(10_000).optional(),
      entries: z.array(normalizedTimeReportEntrySchema).max(10_000).optional(),
      hasMore: z.boolean().optional(),
      truncated: z.boolean().optional(),
    }).passthrough().transform((obj, ctx) => {
      const items = obj.items ?? obj.entries;
      if (!items) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["data"], message: "Missing entries array" });
        return z.NEVER;
      }
      return {
        items,
        truncated: Boolean(obj.truncated || obj.hasMore || items.length >= 10_000),
      };
    }),
  ]),
});

const rawHolidaySchema = z.object({
  id: z.union([klaarinId, z.string().min(1).max(200)]).optional(),
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}/).transform((v) => v.slice(0, 10)),
  name: z.string().trim().min(1).max(250).optional(),
  title: z.string().trim().min(1).max(250).optional(),
  label: z.string().trim().min(1).max(250).optional(),
}).passthrough();

export const normalizedHolidaySchema = rawHolidaySchema.transform((raw, ctx) => {
  const name = raw.name ?? raw.title ?? raw.label;
  if (!name) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["name"], message: "Missing holiday name" });
    return z.NEVER;
  }
  return {
    id: raw.id !== undefined ? String(raw.id) : null,
    date: raw.date,
    name,
  };
});

export const listPersistedHolidaysEnvelopeSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  data: z.union([
    z.array(normalizedHolidaySchema).max(500).transform((items) => ({ items, hasMore: items.length >= 100 })),
    z.object({
      items: z.array(normalizedHolidaySchema).max(500).optional(),
      holidays: z.array(normalizedHolidaySchema).max(500).optional(),
      hasMore: z.boolean().optional(),
    }).passthrough().transform((obj, ctx) => {
      const items = obj.items ?? obj.holidays;
      if (!items) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["data"], message: "Missing holidays array" });
        return z.NEVER;
      }
      return { items, hasMore: Boolean(obj.hasMore) };
    }),
  ]),
});

export type KlaarinTeamRecord = {
  workspace_id: string;
  external_team_id: number;
  name: string;
  parent_team_id: number | null;
  is_selected: boolean;
  external_created_at: string | null;
  external_updated_at: string | null;
  last_synced_at: string;
};

export type KlaarinTeamMemberRow = {
  external_user_id: string;
  display_name: string | null;
  workspace_role: string | null;
  is_active: boolean;
  team_ids: number[];
  team_names: string[];
  task_count: number;
  estimated_hours: number | null;
  unestimated_task_count: number;
  actual_logged_seconds: number | null;
  running_timer_count: number;
  native_total_capacity: number | null;
  native_utilization_pct: number | null;
  native_unavailable_reason: "leave" | "holiday" | null;
  time_data_available: boolean | null;
  availability_status: "time_data" | "estimate_fallback" | "leave" | "holiday" | "no_data";
  last_synced_at: string;
};

export type KlaarinCalendarHolidayRow = {
  holiday_date: string;
  name: string;
  external_holiday_id: string | null;
  last_synced_at: string;
};

export type KlaarinWorkloadSyncRun = {
  id: string;
  sync_kind: "teams" | "time_logs" | "workload" | "calendar";
  team_ids: number[];
  period_from: string | null;
  period_to: string | null;
  started_at: string;
  finished_at: string | null;
  lease_until: string;
  status: "running" | "succeeded" | "failed";
  stage: "connecting" | "retrieving" | "processing" | "saving" | "finished";
  pages: number;
  retrieved: number;
  processed: number;
  details: Record<string, unknown> | null;
  error: KlaarinErrorCode | null;
};

export type KlaarinWorkloadOverview = {
  periodFrom: string;
  periodTo: string;
  teams: KlaarinTeamRecord[];
  selectedTeamIds: number[];
  resolvedTeamIds: number[];
  members: KlaarinTeamMemberRow[];
  holidays: KlaarinCalendarHolidayRow[];
  settings: {
    workingHoursPerDay: number;
    workingDaysPerMonth: number;
    totalMonthlyHours: number;
    timeDataAvailable: boolean;
    retrievedAt: string;
  } | null;
  history: KlaarinWorkloadSyncRun[];
  lastTeamSyncAt: string | null;
  lastTimeSyncAt: string | null;
  lastWorkloadSyncAt: string | null;
  lastCalendarSyncAt: string | null;
};

export const workloadPeriodFiltersSchema = z.object({
  periodFrom: calendarDate.optional(),
  periodTo: calendarDate.optional(),
}).refine(({ periodFrom, periodTo }) => !periodFrom || !periodTo || periodFrom <= periodTo, "Choose an end date on or after the start date.");

export const workloadActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("select_teams"),
    teamIds: z.array(klaarinId).max(100),
  }),
  z.object({
    action: z.literal("sync_teams"),
  }),
  z.object({
    action: z.literal("sync_time_logs"),
    periodFrom: calendarDate,
    periodTo: calendarDate,
    externalProjectId: klaarinId.optional(),
  }),
  z.object({
    action: z.literal("sync_workload"),
    mode: z.enum(["daily", "monthly"]).default("monthly"),
    periodFrom: calendarDate,
    periodTo: calendarDate,
    externalProjectId: klaarinId.optional(),
  }),
  z.object({
    action: z.literal("sync_calendar"),
    periodFrom: calendarDate,
    periodTo: calendarDate,
  }),
]).refine(
  (value) => !("periodFrom" in value && "periodTo" in value) || value.periodFrom <= value.periodTo,
  "Choose an end date on or after the start date.",
);

export type KlaarinNormalizedTimeEntry = z.output<typeof normalizedTimeReportEntrySchema>;
export type KlaarinNormalizedHoliday = z.output<typeof normalizedHolidaySchema>;
export type KlaarinDashboardWorkload = z.output<typeof dashboardWorkloadResponseSchema>["data"];
