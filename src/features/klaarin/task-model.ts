import { z } from "zod";
import type { KlaarinErrorCode } from "./connection-model";

export const klaarinId = z.number().int().positive().safe();
const projectId = z.string().min(1).max(200);
const calendarDate = z.string().date();
const providerTimestamp = z.string().datetime({ offset: true });
const deadlineFilters = z.object({
  deadlineFrom: calendarDate.optional(),
  deadlineTo: calendarDate.optional(),
});
export const taskSyncScope = deadlineFilters.refine(({ deadlineFrom, deadlineTo }) =>
  !deadlineFrom || !deadlineTo || deadlineFrom <= deadlineTo,
"Choose an end date on or after the start date.");
export type TaskSyncScope = z.infer<typeof taskSyncScope>;

export const taskAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), projectId, externalProjectId: klaarinId }),
  z.object({ action: z.literal("sync"), projectId, scope: taskSyncScope }),
]);

export const directoryFilters = z.object({
  projectId: projectId.optional(),
  search: z.string().trim().max(100).default(""),
  status: z.string().min(1).max(100).optional(),
  assigneeId: z.string().min(1).max(200).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export const taskPageSize = 25;

const providerDate = z.union([
  calendarDate,
  providerTimestamp,
  z.string().trim().regex(/^\d{4}-\d{2}-\d{2}(?:[T\s]\S+)?$/),
  z.literal("").transform(() => null),
]).nullish().transform((value) => value ?? null);
const estimate = z.string().regex(/^\d{1,16}(?:\.\d{1,10})?$/).nullable();
const taskIdentity = z.object({
  id: klaarinId,
  projectId: klaarinId,
  updatedAt: providerTimestamp,
});
const providerUrl = z.string().max(2048).nullish().transform((value) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (["https://klaarin.com", "https://app.klaarin.com"].includes(url.origin) &&
      !url.username && !url.password) return url.href;
  } catch {
    // The source URL is optional in the directory when it cannot be verified.
  }
  return null;
});
export const archivedTaskPage = z.object({
  workspaceId: z.string().min(1).max(200),
  items: z.array(z.discriminatedUnion("isPrivate", [
    taskIdentity.extend({ isPrivate: z.literal(true) }),
    taskIdentity.extend({
      isPrivate: z.literal(false),
      name: z.string().min(1).max(8000),
      status: z.string().min(1).max(100),
      priority: z.string().max(100),
      assignee: z.object({
        id: z.string().min(1).max(200),
        displayName: z.string().max(250).nullable(),
      }).nullable(),
      startDate: providerDate,
      deadline: providerDate,
      customEstimatedDays: estimate,
      customEstimatedHours: estimate,
      customEstimatedMinutes: estimate,
      categoryId: klaarinId.nullable(),
      typeId: klaarinId.nullable(),
      timelineId: klaarinId.nullable(),
      url: providerUrl,
      createdAt: providerTimestamp,
    }),
  ])).max(100),
  hasMore: z.boolean(),
  nextCursor: z.string().max(4096).transform((value) => (value === "" ? null : value)).nullish().transform((value) => value ?? null),
});
export const taskPage = archivedTaskPage.extend({
  timezone: z.literal("Asia/Jakarta"),
  filters: z.object({
    projectId: klaarinId,
    mine: z.boolean(),
    deadlineFrom: calendarDate.nullable(),
    deadlineTo: calendarDate.nullable(),
    query: z.string().nullable(),
    status: z.string().nullable(),
  }),
});
export type KlaarinTask = z.infer<typeof taskPage>["items"][number] & { archived: boolean };
export type VisibleTask = Omit<Extract<KlaarinTask, { isPrivate: false }>, "id" | "projectId" | "isPrivate" | "updatedAt">;

export interface TaskProjectLink {
  project_id: string;
  external_project_id: number;
  external_project_name: string;
  localName: string;
}
export interface TaskRun {
  id: string;
  project_id: string;
  status: "running" | "succeeded" | "failed";
  stage: "connecting" | "retrieving" | "processing" | "saving" | "finished";
  deadline_from: string | null;
  deadline_to: string | null;
  started_at: string;
  finished_at: string | null;
  lease_until: string;
  pages: number;
  retrieved: number;
  inserted: number;
  updated: number;
  unchanged: number;
  unavailable: number;
  error: KlaarinErrorCode | null;
}
export interface TaskDirectory {
  projects: { id: string; name: string }[];
  links: TaskProjectLink[];
  history: TaskRun[];
  lastSuccessfulAt: string | null;
  total: number;
  count: number;
  items: { external_task_id: number; project_id: string; payload: VisibleTask; last_synced_at: string }[];
  statuses: string[];
  assignees: { id: string; name: string | null }[];
}
