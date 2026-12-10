"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { Switch } from "@/components/ui/controls";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { klaarinErrorMessage, type KlaarinConnectionSummary } from "./connection-model";
import {
  scheduledStepKeys,
  type KlaarinAutomationOverview, type ScheduledRunStatus, type ScheduledStepKey,
} from "./schedule-model";

const endpoint = "/api/workspace/klaarin/schedule";
const timestamp = (value: string | null) => (value ? formatTimestampJakarta(value) : "—");

function statusVariant(status: ScheduledRunStatus): "success" | "warning" | "error" | "info" | "neutral" {
  switch (status) {
    case "succeeded":
      return "success";
    case "partial":
      return "warning";
    case "failed":
      return "error";
    case "running":
      return "info";
    case "skipped":
    default:
      return "neutral";
  }
}

const stepLabel: Record<ScheduledStepKey, string> = {
  projects: "Projects",
  teams: "Teams",
  calendar: "Holidays",
  workload: "Workload",
  timeLogs: "Time Logs",
  tasks: "Tasks",
};

export function KlaarinScheduledSyncCard({
  accountId,
  connection,
}: {
  accountId: string | undefined;
  connection: KlaarinConnectionSummary | undefined;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["klaarin-automation-overview", accountId];
  const [busy, setBusy] = useState<"run" | "retry" | "toggle" | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "warning"; text: string } | null>(null);

  const query = useQuery({
    queryKey,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<KlaarinAutomationOverview> => {
      const res = await fetch(endpoint, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Could not load scheduled synchronization status.");
      return body;
    },
  });

  const data = query.data;
  const latestRun = data?.runs[0] ?? null;
  const retryableRun = data?.runs.find((r) => (r.status === "partial" || r.status === "failed") && r.attempt < r.max_attempts) ?? null;

  async function runAction(
    kind: "run" | "retry" | "toggle",
    payload: unknown,
    successMsg: string,
  ) {
    setBusy(kind);
    setFeedback(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Scheduled sync action failed.");
      setFeedback({ tone: "success", text: successMsg });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: ["klaarin-workload-overview", accountId] }),
        queryClient.invalidateQueries({ queryKey: ["klaarin-tasks", accountId] }),
        queryClient.invalidateQueries({ queryKey: ["workload-dashboard"] }),
      ]);
    } catch (err) {
      setFeedback({ tone: "warning", text: err instanceof Error ? err.message : "Action failed." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="klaarin-automation-heading" className="min-w-0 space-y-4 rounded-panel border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="klaarin-automation-heading" className="text-subsection font-semibold">
            Automatic Daily Sync &amp; Job Monitoring
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Server-side Supabase Cron ({data?.schedule.cronUtc ?? "0 2 * * *"} UTC = {data?.schedule.localTimeWib ?? "09:00"} WIB daily) triggering Vercel orchestration without active browser sessions.
          </p>
        </div>
        <Badge
          variant={
            data?.freshness.overallStatus === "fresh"
              ? "success"
              : data?.freshness.overallStatus === "auth_required"
                ? "error"
                : "warning"
          }
        >
          {data?.freshness.overallStatus === "fresh"
            ? "Data Fresh"
            : data?.freshness.overallStatus === "auth_required"
              ? "Authorization Required"
              : data?.freshness.overallStatus === "missing"
                ? "Not Yet Synced"
                : "Refresh Needed"}
        </Badge>
      </div>

      {data && !data.schedule.migrationApplied ? (
        <SectionMessage tone="warning" role="status">
          Phase 5 database migration (<code>20261210161956_klaarin_scheduled_sync.sql</code>) has not been applied to this database yet.
        </SectionMessage>
      ) : null}

      {data && data.schedule.migrationApplied && (!data.schedule.cronSecretConfigured || !data.schedule.vaultConfigured) ? (
        <SectionMessage tone="warning" role="status">
          Automated cron readiness incomplete:{" "}
          {!data.schedule.cronSecretConfigured ? "set KLAARIN_CRON_SECRET on Vercel" : ""}
          {!data.schedule.cronSecretConfigured && !data.schedule.vaultConfigured ? " and " : ""}
          {!data.schedule.vaultConfigured ? "provision klaarin_daily_sync_url & klaarin_daily_sync_secret in Supabase Vault" : ""}.
        </SectionMessage>
      ) : null}

      {connection?.error ? (
        <SectionMessage tone="warning" role="status">
          OAuth connection requires attention ({klaarinErrorMessage[connection.error]}) before scheduled runs can succeed.
        </SectionMessage>
      ) : null}

      {query.error ? <SectionMessage tone="warning" role="status">{query.error.message}</SectionMessage> : null}
      {feedback ? <SectionMessage tone={feedback.tone} role="status">{feedback.text}</SectionMessage> : null}

      {/* Daily Schedule Toggle & Readiness Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-border bg-muted/30 px-3.5 py-2.5 text-xs">
        <div>
          <div className="font-medium text-foreground">Daily Automatic Synchronization (09:00 WIB)</div>
          <p className="text-muted-foreground">
            Cron: <span className="font-mono">{data?.schedule.jobName ?? "klaarin-daily-sync"}</span> ·
            DB TZ: <span className="font-mono">{data?.schedule.dbTimezone ?? "UTC"}</span> ·
            Job: {data?.schedule.jobActive ? "Active" : "Inactive"} ·
            Vault: {data?.schedule.vaultConfigured ? "Configured" : "Pending"} ·
            Next WIB window: {data ? timestamp(data.schedule.nextRunAt) : "—"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            checked={Boolean(data?.dailyAutoSyncEnabled)}
            disabled={busy !== null || !data}
            aria-label="Enable daily automatic Klaarin synchronization"
            onCheckedChange={(checked) =>
              void runAction(
                "toggle",
                { action: "toggle_auto_sync", enabled: checked },
                checked ? "Daily 09:00 WIB synchronization enabled." : "Daily 09:00 WIB synchronization paused.",
              )
            }
          />
          <span className="text-xs font-medium">{data?.dailyAutoSyncEnabled ? "Enabled" : "Paused"}</span>
        </div>
      </div>

      {/* Data Freshness Indicators */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {(data?.freshness.domains ?? []).map((domain) => (
          <div key={domain.key} className="rounded-panel border border-border p-2.5 text-xs">
            <div className="flex items-center justify-between gap-1">
              <span className="font-medium">{domain.label}</span>
              <Badge variant={!domain.lastSyncedAt ? "neutral" : domain.isStale ? "warning" : "success"}>
                {!domain.lastSyncedAt ? "Missing" : domain.isStale ? "Stale" : "Fresh"}
              </Badge>
            </div>
            <div className="mt-1 truncate text-[11px] text-muted-foreground tabular-nums">
              {timestamp(domain.lastSyncedAt)}
            </div>
          </div>
        ))}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          loading={busy === "run"}
          disabled={busy !== null || !connection?.details}
          onClick={() => void runAction("run", { action: "run_now" }, "Full Klaarin synchronization finished.")}
        >
          Run Full Sync Now
        </Button>
        {retryableRun ? (
          <Button
            size="sm"
            variant="outline"
            loading={busy === "retry"}
            disabled={busy !== null}
            onClick={() => void runAction("retry", { action: "retry", runId: retryableRun.id }, "Retry attempt completed.")}
          >
            Retry Failed Steps (Attempt {retryableRun.attempt + 1}/{retryableRun.max_attempts})
          </Button>
        ) : null}
        <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Refresh Status
        </Button>
        {latestRun?.next_retry_at ? (
          <span className="text-xs text-muted-foreground">
            Next retry eligible: {timestamp(latestRun.next_retry_at)}
          </span>
        ) : null}
      </div>

      {/* Scheduled Runs History */}
      <div tabIndex={0} role="region" aria-label="Klaarin automated sync history" className="overflow-auto rounded-panel border border-border">
        <table className="w-full text-left text-xs">
          <caption className="px-3 py-2 text-left font-medium">
            Orchestration Run History ({data?.runs.length ?? 0})
          </caption>
          <thead className="bg-muted text-text-secondary">
            <tr>
              <th scope="col" className="px-3 py-2">Started (WIB)</th>
              <th scope="col" className="px-3 py-2">Trigger</th>
              <th scope="col" className="px-3 py-2">Status</th>
              <th scope="col" className="px-3 py-2">Attempt</th>
              <th scope="col" className="px-3 py-2">Step Outcomes</th>
              <th scope="col" className="px-3 py-2">Error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {(data?.runs ?? []).map((run) => (
              <tr key={run.id}>
                <td className="px-3 py-2 whitespace-nowrap">{timestamp(run.started_at)}</td>
                <td className="px-3 py-2 font-mono">{run.trigger}</td>
                <td className="px-3 py-2">
                  <Badge variant={statusVariant(run.status)}>{run.status}</Badge>
                </td>
                <td className="px-3 py-2">{run.attempt}/{run.max_attempts}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    {scheduledStepKeys.map((key) => {
                      const step = run.steps[key];
                      if (!step) return null;
                      return (
                        <Badge
                          key={key}
                          variant={step.status === "succeeded" ? "success" : step.status === "failed" ? "error" : "neutral"}
                          title={step.message ?? (step.error ? klaarinErrorMessage[step.error] : undefined)}
                        >
                          {stepLabel[key]}: {step.status}{step.retries > 0 ? ` (${step.retries}r)` : ""}
                        </Badge>
                      );
                    })}
                  </div>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  {run.error ? klaarinErrorMessage[run.error] : "—"}
                </td>
              </tr>
            ))}
            {!data?.runs.length ? (
              <tr>
                <td colSpan={6} className="px-3 py-3 text-muted-foreground">
                  No orchestration runs recorded yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* Postgres pg_cron & pg_net logs */}
      {(data?.cronRuns.length || data?.httpResponses.length) ? (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">
            Postgres pg_cron &amp; pg_net telemetry ({data.cronRuns.length} cron runs · {data.httpResponses.length} HTTP callbacks)
          </summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <div>
              <h3 className="mb-1 font-medium text-muted-foreground">cron.job_run_details</h3>
              <ul className="space-y-1 text-muted-foreground">
                {data.cronRuns.map((row) => (
                  <li key={row.runid}>
                    {timestamp(row.start_time)} · <span className="font-mono">{row.status}</span>
                    {row.return_message ? ` · ${row.return_message}` : ""}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-1 font-medium text-muted-foreground">net._http_response</h3>
              <ul className="space-y-1 text-muted-foreground">
                {data.httpResponses.map((res) => (
                  <li key={res.id}>
                    {timestamp(res.created)} · HTTP {res.status_code ?? "—"}
                    {res.timed_out ? " (timed out)" : ""}
                    {res.error_msg ? ` · ${res.error_msg}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </details>
      ) : null}
    </section>
  );
}
