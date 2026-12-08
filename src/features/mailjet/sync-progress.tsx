"use client";

import { Button } from "@/components/ui/button";
import type { MailjetStatus, MailjetSyncProgress } from "./model";
import type { ManualSyncState } from "./use-mailjet";

function percentage(progress?: MailjetSyncProgress) {
  if (progress?.stage === "statistics")
    return Math.floor((100 * (progress.completed + 2)) / (progress.total + 4));
  if (progress?.stage === "saving")
    return Math.floor((100 * (progress.total + 2)) / (progress.total + 4));
  if (progress?.stage === "finalizing")
    return Math.floor((100 * (progress.total + 3)) / (progress.total + 4));
  return undefined;
}

function operation(progress?: MailjetSyncProgress) {
  switch (progress?.stage) {
    case "campaigns":
      return "Discovering campaigns and reading Mailjet pages";
    case "statistics":
      return "Retrieving campaign statistics";
    case "saving":
      return "Saving synchronized campaigns";
    case "finalizing":
      return "Finalizing synchronization";
    default:
      return "Connecting to Mailjet";
  }
}

export function MailjetSyncProgressView({
  state,
  status,
  reconnect,
}: {
  state?: ManualSyncState;
  status?: MailjetStatus;
  reconnect: () => void;
}) {
  const complete = state?.type === "complete";
  const syncing =
    state?.type === "progress" ||
    state?.type === "starting" ||
    Boolean(status?.syncing);
  const error =
    state?.type === "failure" ? state.message : status?.lastFailure?.message;
  if (!complete && !syncing && !error) return null;
  if (!complete && !syncing)
    return (
      <p role="alert" className="text-xs text-error">
        Last sync failed. {error}
      </p>
    );

  const progress =
    state?.type === "progress" ? state.progress : status?.progress;
  const percent = complete ? 100 : percentage(progress);
  const count =
    progress?.stage === "statistics"
      ? `${progress.completed} of ${progress.total} campaigns processed`
      : progress?.stage === "saving" || progress?.stage === "finalizing"
        ? `${progress.total} of ${progress.total} campaigns processed`
        : progress?.stage === "campaigns"
          ? `${progress.scanned} records scanned`
          : "";
  return (
    <div
      className="space-y-2 rounded-md border border-border bg-surface p-3 text-xs"
      aria-label="Mailjet synchronization"
    >
      <p role="status" className="font-medium">
        {complete
          ? `Synchronized ${state.count} ${state.count === 1 ? "campaign" : "campaigns"}.`
          : `Synchronizing Mailjet${percent === undefined ? "…" : ` — ${percent}%`}`}
      </p>
      <div
        role="progressbar"
        aria-label="Mailjet synchronization progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        {percent === undefined ? (
          <div className="h-full w-1/3 rounded-full bg-primary/70 motion-safe:animate-pulse" />
        ) : (
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${percent}%` }}
          />
        )}
      </div>
      {!complete ? (
        <div className="flex flex-wrap items-center justify-between gap-1 text-muted-foreground">
          <span>{operation(progress)}</span>
          <span className="tabular-nums">{count}</span>
          {state?.type === "paused" || state?.type === "failure" ? (
            <Button variant="ghost" size="xs" onClick={reconnect}>
              Reconnect progress
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
