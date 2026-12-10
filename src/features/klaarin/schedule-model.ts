import { z } from "zod";
import type { KlaarinErrorCode } from "./connection-model";

export const scheduledStepKeys = ["projects", "teams", "calendar", "workload", "timeLogs", "tasks"] as const;
export type ScheduledStepKey = (typeof scheduledStepKeys)[number];

export type ScheduledTrigger = "cron" | "manual" | "retry";
export type ScheduledRunStatus = "running" | "succeeded" | "partial" | "failed" | "skipped";
export type ScheduledStepStatus = "succeeded" | "failed" | "skipped" | "deferred";

export interface ScheduledStepResult {
  status: ScheduledStepStatus;
  retries: number;
  processed: number;
  error: KlaarinErrorCode | null;
  message: string | null;
}

export interface ScheduledSyncRun {
  id: string;
  workspace_id: string;
  trigger: ScheduledTrigger;
  status: ScheduledRunStatus;
  attempt: number;
  max_attempts: number;
  parent_run_id: string | null;
  requested_by: string | null;
  started_at: string;
  lease_until: string;
  finished_at: string | null;
  next_retry_at: string | null;
  steps: Partial<Record<ScheduledStepKey, ScheduledStepResult>>;
  summary: Record<string, unknown> | null;
  error: KlaarinErrorCode | null;
}

export interface FreshnessDomainStatus {
  key: ScheduledStepKey;
  label: string;
  lastSyncedAt: string | null;
  isStale: boolean;
}

export interface KlaarinAutomationOverview {
  dailyAutoSyncEnabled: boolean;
  schedule: {
    jobName: string;
    cronUtc: string;
    localTimeWib: string;
    timezone: string;
    nextRunAt: string;
    dbTimezone: string | null;
    jobActive: boolean;
    migrationApplied: boolean;
    cronSecretConfigured: boolean;
    vaultConfigured: boolean;
    vaultUrlConfigured: boolean;
    vaultSecretConfigured: boolean;
  };
  freshness: {
    klaarinConnected: boolean;
    refreshSupported: boolean;
    overallStatus: "fresh" | "stale" | "missing" | "auth_required";
    domains: FreshnessDomainStatus[];
  };
  runs: ScheduledSyncRun[];
  cronRuns: {
    runid: number;
    status: string;
    return_message: string | null;
    start_time: string;
    end_time: string | null;
  }[];
  httpResponses: {
    id: number;
    status_code: number | null;
    timed_out: boolean | null;
    error_msg: string | null;
    created: string;
  }[];
}

export const scheduleActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("run_now") }),
  z.object({ action: z.literal("retry"), runId: z.string().uuid() }),
  z.object({ action: z.literal("toggle_auto_sync"), enabled: z.boolean() }),
]);

export const cronRequestBodySchema = z.object({
  trigger: z.enum(["cron", "retry"]).default("cron"),
  runId: z.string().uuid().optional(),
}).optional();
