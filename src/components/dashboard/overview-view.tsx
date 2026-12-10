"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { cn } from "@/lib/utils/cn";

const ManagementOverviewDashboard = dynamic(
  () => import("@/components/dashboard/management-overview-dashboard").then((m) => m.ManagementOverviewDashboard),
  {
    loading: () => (
      <div className="space-y-4 py-4" role="status">
        <div className="h-10 w-64 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-44 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    ),
  },
);

const BaselineOverviewView = dynamic(
  () => import("@/components/dashboard/baseline-overview-view").then((m) => m.BaselineOverviewView),
  {
    loading: () => (
      <div className="space-y-4 py-4" role="status">
        <div className="h-10 w-64 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-44 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    ),
  },
);

export function OverviewView() {
  const { supabaseConfigured } = useAuthSession();
  const [sourceMode, setSourceMode] = useState<"management" | "baseline">(
    supabaseConfigured ? "management" : "baseline",
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div
          role="group"
          aria-label="Dashboard source view"
          className="inline-flex rounded-panel border border-border bg-surface p-1 text-xs"
        >
          {supabaseConfigured ? (
            <button
              type="button"
              aria-pressed={sourceMode === "management"}
              onClick={() => setSourceMode("management")}
              className={cn(
                "rounded-control px-3 py-1.5 font-medium transition-colors cursor-pointer",
                sourceMode === "management"
                  ? "bg-selected-surface text-foreground"
                  : "text-text-secondary hover:bg-muted hover:text-foreground",
              )}
            >
              Project Health &amp; Operations
            </button>
          ) : null}
          <button
            type="button"
            aria-pressed={sourceMode === "baseline"}
            onClick={() => setSourceMode("baseline")}
            className={cn(
              "rounded-control px-3 py-1.5 font-medium transition-colors cursor-pointer",
              sourceMode === "baseline"
                ? "bg-selected-surface text-foreground"
                : "text-text-secondary hover:bg-muted hover:text-foreground",
            )}
          >
            {supabaseConfigured ? "Baseline Executive Summary (Excel & Manual)" : "Portfolio Executive Summary (Demo)"}
          </button>
        </div>

        <span className="text-xs text-muted-foreground">
          {sourceMode === "management"
            ? "Deterministic project health, deadlines, bottlenecks, and workload from synchronized Klaarin data"
            : "Consolidated Master Timeline Excel & manual baseline overview"}
        </span>
      </div>

      {sourceMode === "management" && supabaseConfigured ? (
        <ManagementOverviewDashboard />
      ) : (
        <BaselineOverviewView />
      )}
    </div>
  );
}
