import { z } from "zod";
import { DEFAULT_APP_SETTINGS } from "@/data/mock-dataset";
import { DEFAULT_ACTIVITY_STATUSES } from "@/lib/utils/status-colors";
import type { ReportingDataset } from "@/types/domain";

// On-disk contract. A brand or demo data update must never change this version.
export const WORKSPACE_SCHEMA = 2;
export const LEGACY_BROWSER_KEY = "pm-cortex:dataset:v2";
const id = z.string().min(1);
const record = z.object({ id }).passthrough();
const records = z.array(record);
const settings = z.object({
  general: z.object({ appName: z.string() }),
  appearance: z.object({ theme: z.enum(["light", "dark", "system"]) }),
  workingCapacity: z.object({
    holidays: z.array(z.unknown()),
    workingDays: z.array(z.number()),
  }),
  timeline: z.object({ buckets: z.array(z.unknown()) }),
  sync: z.object({ protectManualOverrides: z.boolean() }),
});
const structure = z.object({
  version: z.literal(WORKSPACE_SCHEMA),
  lastSyncedAt: z.string(),
  projects: z.array(
    record.extend({ name: z.string(), aliases: z.array(z.string()).optional() })
  ),
  statuses: records,
  integrations: records,
  activityGroups: records.optional(),
  timelineRows: z.array(record.extend({ projectId: id, name: z.string() })),
  timelineEntries: z.array(
    record.extend({
      projectId: id,
      rowId: id,
      year: z.number(),
      month: z.number(),
      week: z.number(),
      source: z.enum(["excel", "manual", "klaarin"]),
    })
  ),
  klaarinTasks: records,
  taskMappings: records,
  teamMembers: records,
  timeEntries: records,
  manualOverrides: records,
  syncLogs: records,
  auditLogs: records,
  importBatches: records,
  settings,
  workspaceUpdatedAt: z.string().optional(),
});

export function assertWorkspace(
  value: unknown
): asserts value is ReportingDataset {
  if (!structure.safeParse(value).success)
    throw Error("Incomplete or unsupported workspace snapshot.");
  const data = value as ReportingDataset;
  if (
    !data.settings.workingCapacity.workingDays.every(
      (day) => Number.isInteger(day) && day >= 0 && day <= 7
    )
  )
    throw Error("Invalid workspace working days.");
  for (const collection of Object.values(data)) {
    if (
      Array.isArray(collection) &&
      new Set(collection.map((r) => r.id)).size !== collection.length
    )
      throw Error("Duplicate record ID in workspace.");
  }
  const projects = new Set(data.projects.map((p) => p.id));
  const groups = new Map(data.activityGroups?.map((g) => [g.id, g.projectId]));
  const rows = new Map(data.timelineRows.map((r) => [r.id, r.projectId]));
  if (
    [
      ...(data.activityGroups ?? []),
      ...data.timelineRows,
      ...data.integrations,
      ...data.taskMappings,
      ...data.klaarinTasks,
      ...data.timeEntries,
    ].some((r) => !projects.has(r.projectId)) ||
    data.timelineRows.some(
      (r) => r.groupId && groups.get(r.groupId) !== r.projectId
    ) ||
    data.taskMappings.some((m) => rows.get(m.targetRowId) !== m.projectId) ||
    data.klaarinTasks.some(
      (t) => t.rowId && rows.get(t.rowId) !== t.projectId
    ) ||
    [...data.timelineEntries, ...data.manualOverrides].some(
      (e) => rows.get(e.rowId) !== e.projectId
    )
  )
    throw Error("Broken project or activity relationship in workspace.");
}

export function emptyWorkspace(): ReportingDataset {
  return {
    version: WORKSPACE_SCHEMA,
    lastSyncedAt: new Date(0).toISOString(),
    projects: [],
    statuses: structuredClone(DEFAULT_ACTIVITY_STATUSES),
    integrations: [],
    activityGroups: [],
    timelineRows: [],
    timelineEntries: [],
    klaarinTasks: [],
    taskMappings: [],
    teamMembers: [],
    timeEntries: [],
    manualOverrides: [],
    syncLogs: [],
    auditLogs: [],
    importBatches: [],
    settings: structuredClone(DEFAULT_APP_SETTINGS),
  };
}

export function workspaceBackup(dataset: ReportingDataset) {
  assertWorkspace(dataset);
  return {
    format: "reporting-workspace/v1",
    schemaVersion: dataset.version,
    createdAt: new Date().toISOString(),
    counts: Object.fromEntries(
      Object.entries(dataset)
        .filter(([, v]) => Array.isArray(v))
        .map(([k, v]) => [k, v.length])
    ),
    relationships: {
      timelineRows: ["projectId", "groupId"],
      timelineEntries: ["projectId", "rowId", "importBatchId"],
      manualOverrides: ["cellKey", "projectId", "rowId"],
    },
    dataset,
  };
}
