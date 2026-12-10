import { z } from "zod";
import type { KlaarinErrorCode } from "./connection-model";

export const scheduledStepKeys = ["projects", "teams", "calendar", "workload", "timeLogs", "tasks"] as const;
export type ScheduledStepKey = (typeof scheduledStepKeys)[number];

export type ScheduledTrigger = "cron" | "manual" | "retry";
export type ScheduledRunStatus = "running" | "succeeded" | "partial" | "failed" | "skipped";
export type ScheduledStepStatus = "succeeded" | "failed" | "skipped" | "deferred";

export type AutomationEffectiveStatus =
  | "setup_required"
  | "disabled"
  | "enabled"
  | "running"
  | "degraded"
  | "reauth_required"
  | "status_unavailable";

export interface AutomationReadinessSummary {
  effectiveStatus: AutomationEffectiveStatus;
  label: string;
  desiredPreference: "enabled" | "disabled";
  mandatoryConfigReady: boolean;
  manualSyncReady: boolean;
  nextScheduledWindowGuaranteed: boolean;
  missingPrerequisites: string[];
  summary: string;
}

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
  mappedProjectCount?: number;
  totalDiscoveredProjects?: number;
  readiness?: AutomationReadinessSummary;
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

/**
 * Separates user preference (`dailyAutoSyncEnabled`) from verified runtime scheduler
 * prerequisites so the UI never displays Enabled when cron is inactive or secrets are missing.
 */
export function evaluateAutomationReadiness(params: {
  dailyAutoSyncEnabled: boolean;
  migrationApplied: boolean;
  cronSecretConfigured: boolean;
  vaultConfigured: boolean;
  vaultUrlConfigured?: boolean;
  vaultSecretConfigured?: boolean;
  jobActive: boolean;
  klaarinConnected: boolean;
  latestRunStatus?: ScheduledRunStatus | null;
}): AutomationReadinessSummary {
  const {
    dailyAutoSyncEnabled,
    migrationApplied,
    cronSecretConfigured,
    vaultConfigured,
    vaultUrlConfigured = vaultConfigured,
    vaultSecretConfigured = vaultConfigured,
    jobActive,
    klaarinConnected,
    latestRunStatus = null,
  } = params;

  const missingPrerequisites: string[] = [];
  if (!migrationApplied) {
    missingPrerequisites.push("Phase 5 database migration (20261210161956_klaarin_scheduled_sync.sql)");
  }
  if (!cronSecretConfigured) {
    missingPrerequisites.push("KLAARIN_CRON_SECRET server environment variable");
  }
  if (!vaultUrlConfigured) {
    missingPrerequisites.push("klaarin_daily_sync_url Vault secret");
  }
  if (!vaultSecretConfigured) {
    missingPrerequisites.push("klaarin_daily_sync_secret Vault secret");
  }
  if (migrationApplied && !jobActive) {
    missingPrerequisites.push("pg_cron job klaarin-daily-sync inactive");
  }

  const mandatoryConfigReady =
    migrationApplied && cronSecretConfigured && vaultConfigured && jobActive;
  const desiredPreference = dailyAutoSyncEnabled ? "enabled" : "disabled";
  const manualSyncReady = klaarinConnected;

  if (!migrationApplied) {
    return {
      effectiveStatus: "status_unavailable",
      label: "Status Unavailable",
      desiredPreference,
      mandatoryConfigReady: false,
      manualSyncReady,
      nextScheduledWindowGuaranteed: false,
      missingPrerequisites,
      summary: "Scheduled synchronization metadata is unavailable until the Phase 5 migration is applied.",
    };
  }

  if (!cronSecretConfigured || !vaultConfigured) {
    return {
      effectiveStatus: "setup_required",
      label: "Setup Required",
      desiredPreference,
      mandatoryConfigReady: false,
      manualSyncReady,
      nextScheduledWindowGuaranteed: false,
      missingPrerequisites,
      summary: manualSyncReady
        ? "Automatic cron setup is incomplete. Manual synchronization remains available."
        : "Automatic cron setup and Klaarin authorization are required.",
    };
  }

  if (!dailyAutoSyncEnabled) {
    return {
      effectiveStatus: "disabled",
      label: "Disabled",
      desiredPreference,
      mandatoryConfigReady,
      manualSyncReady,
      nextScheduledWindowGuaranteed: false,
      missingPrerequisites,
      summary: "Daily automatic synchronization is paused by administrator preference. Manual runs remain available.",
    };
  }

  if (!jobActive) {
    return {
      effectiveStatus: "setup_required",
      label: "Setup Required",
      desiredPreference,
      mandatoryConfigReady: false,
      manualSyncReady,
      nextScheduledWindowGuaranteed: false,
      missingPrerequisites,
      summary: "Daily auto-sync preference is enabled, but the Supabase pg_cron job is currently inactive.",
    };
  }

  if (latestRunStatus === "running") {
    return {
      effectiveStatus: "running",
      label: "Running",
      desiredPreference,
      mandatoryConfigReady: true,
      manualSyncReady,
      nextScheduledWindowGuaranteed: true,
      missingPrerequisites,
      summary: "Scheduled Klaarin synchronization is currently executing.",
    };
  }

  if (!klaarinConnected) {
    return {
      effectiveStatus: "reauth_required",
      label: "Reauthorization Required",
      desiredPreference,
      mandatoryConfigReady: true,
      manualSyncReady: false,
      nextScheduledWindowGuaranteed: false,
      missingPrerequisites,
      summary: "Scheduler configuration is active, but Klaarin OAuth authorization needs renewal before runs can succeed.",
    };
  }

  if (latestRunStatus === "failed" || latestRunStatus === "partial") {
    return {
      effectiveStatus: "degraded",
      label: "Degraded",
      desiredPreference,
      mandatoryConfigReady: true,
      manualSyncReady: true,
      nextScheduledWindowGuaranteed: true,
      missingPrerequisites,
      summary: `Automatic daily schedule is active, though the latest run finished with status "${latestRunStatus}".`,
    };
  }

  return {
    effectiveStatus: "enabled",
    label: "Enabled",
    desiredPreference,
    mandatoryConfigReady: true,
    manualSyncReady: true,
    nextScheduledWindowGuaranteed: true,
    missingPrerequisites,
    summary: "Daily automatic synchronization is configured, authorized, and scheduled for 09:00 WIB.",
  };
}
