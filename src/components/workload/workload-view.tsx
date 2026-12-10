"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { cn } from "@/lib/utils/cn";

const KlaarinWorkloadDashboard = dynamic(
  () => import("./klaarin-workload-dashboard").then((m) => m.KlaarinWorkloadDashboard),
  {
    loading: () => (
      <div className="space-y-4 py-4" role="status">
        <div className="h-10 w-64 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-44 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    ),
  },
);

const HistoricalManualWorkloadView = dynamic(
  () => import("./manual-workload-baseline-view").then((m) => m.HistoricalManualWorkloadView),
  {
    loading: () => (
      <div className="space-y-4 py-4" role="status">
        <div className="h-10 w-64 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-44 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    ),
  },
);

export function TeamWorkloadView() {
  const { supabaseConfigured } = useAuthSession();
  const [sourceMode, setSourceMode] = useState<"klaarin" | "manual">(
    supabaseConfigured ? "klaarin" : "manual",
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div
          role="group"
          aria-label="Workload data source"
          className="inline-flex rounded-panel border border-border bg-surface p-1 text-xs"
        >
          {supabaseConfigured ? (
            <button
              type="button"
              aria-pressed={sourceMode === "klaarin"}
              onClick={() => setSourceMode("klaarin")}
              className={cn(
                "rounded-control px-3 py-1.5 font-medium transition-colors cursor-pointer",
                sourceMode === "klaarin"
                  ? "bg-selected-surface text-foreground"
                  : "text-text-secondary hover:bg-muted hover:text-foreground",
              )}
            >
              Klaarin Operational Workload
            </button>
          ) : null}
          <button
            type="button"
            aria-pressed={sourceMode === "manual"}
            onClick={() => setSourceMode("manual")}
            className={cn(
              "rounded-control px-3 py-1.5 font-medium transition-colors cursor-pointer",
              sourceMode === "manual"
                ? "bg-selected-surface text-foreground"
                : "text-text-secondary hover:bg-muted hover:text-foreground",
            )}
          >
            {supabaseConfigured ? "Historical Manual Baseline" : "Workspace Workload Baseline (Demo)"}
          </button>
        </div>

        <span className="text-xs text-muted-foreground">
          {sourceMode === "klaarin"
            ? "Powered by synchronized Klaarin teams, time reports, capacity, and holidays"
            : "Isolated manual & Excel baseline reporting"}
        </span>
      </div>

      {sourceMode === "klaarin" && supabaseConfigured ? (
        <KlaarinWorkloadDashboard />
      ) : (
        <HistoricalManualWorkloadView />
      )}
    </div>
  );
}
