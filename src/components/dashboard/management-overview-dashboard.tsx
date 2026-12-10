"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer,
  Tooltip as RechartsTooltip, XAxis, YAxis,
} from "recharts";
import {
  ArrowDownUp, ChevronLeft, ChevronRight, ExternalLink, Info, RefreshCw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionMessage } from "@/components/ui/feedback";
import { Input, NativeSelect, SearchInput } from "@/components/ui/input";
import { DataTable, TableViewport } from "@/components/ui/table";
import { useAuthSession } from "@/hooks/use-auth-context";
import {
  projectHealthVariant,
  type ManagementOverviewResponse,
  type ProjectHealthStatus,
} from "@/features/overview/dashboard-model";
import type { WorkloadViewMode } from "@/features/klaarin/workload-dashboard-model";
import { getJakartaDateString } from "@/lib/calculations/klaarin-workload";
import { formatTimestampJakarta, getDaysInMonth, pad2 } from "@/lib/utils/date";
import { cn } from "@/lib/utils/cn";

const ProjectDetailDrawer = dynamic(
  () => import("./project-detail-drawer").then((m) => m.ProjectDetailDrawer),
  { ssr: false },
);

type ProjectSortKey = "health" | "name" | "completion" | "overdue" | "actualHours";
export type DashboardProjectScope = "mapped" | "fynflow" | "all";

function diagnosticHref(category: string, fallbackHref?: string): string {
  switch (category) {
    case "no_approved_mappings":
      return "/integration?tab=projects";
    case "no_team_selected":
    case "migration_missing":
      return "/integration?tab=workload";
    case "sync_required":
      return "/integration?tab=tasks";
    case "missing_oauth_scopes":
      return "/integration?tab=overview";
    default:
      return fallbackHref || "/integration";
  }
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function shiftMonth(isoDate: string, deltaMonths: number): { from: string; to: string } {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7));
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const targetYear = dt.getUTCFullYear();
  const targetMonth = dt.getUTCMonth() + 1;
  return {
    from: `${targetYear}-${pad2(targetMonth)}-01`,
    to: `${targetYear}-${pad2(targetMonth)}-${pad2(getDaysInMonth(targetYear, targetMonth))}`,
  };
}

function freshnessBadge(state: ManagementOverviewResponse["freshness"]["overallState"]) {
  switch (state) {
    case "complete":
      return { label: "Data Complete & Current", variant: "success" as const };
    case "partial":
      return { label: "Partial Coverage", variant: "info" as const };
    case "stale":
      return { label: "Stale Data (>26h)", variant: "warning" as const };
    case "failed":
      return { label: "Latest Sync Failed", variant: "error" as const };
    case "reauth_required":
      return { label: "Reauthorization Required", variant: "error" as const };
    case "missing":
    default:
      return { label: "Sync Data Missing", variant: "neutral" as const };
  }
}

export function ManagementOverviewDashboard({
  initialProjectScope = "mapped",
}: {
  initialProjectScope?: DashboardProjectScope;
} = {}) {
  const queryClient = useQueryClient();
  const { effectiveRole } = useAuthSession();
  const isAdmin = effectiveRole === "administrator";
  const todayWib = getJakartaDateString();
  const initMonth = shiftMonth(todayWib, 0);

  const [mode, setMode] = useState<WorkloadViewMode>("monthly");
  const [from, setFrom] = useState(initMonth.from);
  const [to, setTo] = useState(initMonth.to);
  const [weekBucket, setWeekBucket] = useState<number>(() => {
    const day = Number(todayWib.slice(8, 10));
    return day <= 7 ? 1 : day <= 14 ? 2 : day <= 21 ? 3 : 4;
  });
  const [teamId, setTeamId] = useState<string>("");
  const [projectScope, setProjectScope] = useState<DashboardProjectScope>(initialProjectScope);
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [assigneeId, setAssigneeId] = useState<string>("");
  const [upcomingDays, setUpcomingDays] = useState<number>(7);
  const [search, setSearch] = useState("");
  const [healthFilter, setHealthFilter] = useState<ProjectHealthStatus | "all">("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortKey, setSortKey] = useState<ProjectSortKey>("health");
  const [sortAsc, setSortAsc] = useState(false);
  const [queueTab, setQueueTab] = useState<"overdue" | "upcoming" | "review">("overdue");
  const [detailProjectKey, setDetailProjectKey] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["overview-dashboard", mode, from, to, weekBucket, teamId, projectFilter, assigneeId, upcomingDays],
    retry: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<ManagementOverviewResponse> => {
      const params = new URLSearchParams({
        mode,
        from,
        to,
        project: projectFilter,
        upcomingDays: String(upcomingDays),
      });
      if (mode === "weekly") params.set("week", String(weekBucket));
      if (teamId) params.set("teamId", teamId);
      if (assigneeId) params.set("assigneeId", assigneeId);
      const res = await fetch(`/api/overview/dashboard?${params}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Failed to load management overview.");
      return body;
    },
  });

  const detailQuery = useQuery({
    queryKey: ["overview-dashboard-detail", detailProjectKey, mode, from, to, weekBucket, teamId, assigneeId, upcomingDays],
    enabled: Boolean(detailProjectKey),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<ManagementOverviewResponse> => {
      const params = new URLSearchParams({
        mode,
        from,
        to,
        project: projectFilter,
        upcomingDays: String(upcomingDays),
        projectDetailId: detailProjectKey!,
      });
      if (mode === "weekly") params.set("week", String(weekBucket));
      if (teamId) params.set("teamId", teamId);
      if (assigneeId) params.set("assigneeId", assigneeId);
      const res = await fetch(`/api/overview/dashboard?${params}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Failed to load project detail.");
      return body;
    },
  });

  const data = query.data;

  function selectMode(next: WorkloadViewMode) {
    setMode(next);
    if (next === "daily") {
      setFrom(todayWib);
      setTo(todayWib);
    } else if (next === "weekly") {
      const day = Number(todayWib.slice(8, 10));
      setWeekBucket(day <= 7 ? 1 : day <= 14 ? 2 : day <= 21 ? 3 : 4);
      setFrom(initMonth.from);
      setTo(initMonth.to);
    } else if (next === "monthly") {
      const m = shiftMonth(from, 0);
      setFrom(m.from);
      setTo(m.to);
    }
  }

  function stepPeriod(dir: -1 | 1) {
    if (mode === "daily") {
      const next = shiftIsoDate(from, dir);
      setFrom(next);
      setTo(next);
    } else if (mode === "weekly") {
      const nextW = weekBucket + dir;
      if (nextW >= 1 && nextW <= 4) {
        setWeekBucket(nextW);
      } else {
        const nextM = shiftMonth(from, dir);
        setFrom(nextM.from);
        setTo(nextM.to);
        setWeekBucket(dir > 0 ? 1 : 4);
      }
    } else {
      const nextM = shiftMonth(from, dir);
      setFrom(nextM.from);
      setTo(nextM.to);
    }
  }

  function toggleSort(key: ProjectSortKey) {
    if (sortKey === key) setSortAsc(!sortAsc);
    else {
      setSortKey(key);
      setSortAsc(key === "name");
    }
  }

  const scopedProjectOptions = useMemo(() => {
    const opts = data?.options.projects ?? [];
    if (projectScope === "mapped") return opts.filter((p) => p.isMapped);
    if (projectScope === "fynflow") return opts.filter((p) => p.isMapped || p.key.startsWith("local:"));
    return opts;
  }, [data?.options.projects, projectScope]);

  const mappedProjectsTotal = useMemo(
    () => (data?.projects ?? []).filter((p) => p.isMapped).length,
    [data?.projects],
  );

  const fynflowProjectsTotal = useMemo(
    () => (data?.projects ?? []).filter((p) => p.isMapped || p.projectId !== null).length,
    [data?.projects],
  );

  const scopedProjects = useMemo(() => {
    const list = data?.projects ?? [];
    if (projectScope === "mapped") return list.filter((p) => p.isMapped);
    if (projectScope === "fynflow") return list.filter((p) => p.isMapped || p.projectId !== null);
    return list;
  }, [data?.projects, projectScope]);

  const projectStatuses = useMemo(
    () => [...new Set(scopedProjects.map((p) => p.nativeProjectStatus))].sort(),
    [scopedProjects],
  );

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const healthRank: Record<ProjectHealthStatus, number> = {
      "At Risk": 0, "Needs Attention": 1, "On Track": 2, "On Hold": 3, "Completed": 4, "Data Unavailable": 5,
    };
    return [...scopedProjects]
      .filter((p) => (healthFilter === "all" ? true : p.health === healthFilter))
      .filter((p) => (statusFilter === "all" ? true : p.nativeProjectStatus === statusFilter))
      .filter((p) => !q || p.projectName.toLowerCase().includes(q) || p.projectCode.toLowerCase().includes(q) || (p.externalProjectName ?? "").toLowerCase().includes(q))
      .sort((a, b) => {
        let cmp = 0;
        switch (sortKey) {
          case "name":
            cmp = a.projectName.localeCompare(b.projectName);
            break;
          case "completion":
            cmp = (a.taskCompletionPct ?? -1) - (b.taskCompletionPct ?? -1);
            break;
          case "overdue":
            cmp = a.overdueTasks - b.overdueTasks;
            break;
          case "actualHours":
            cmp = (a.actualHours ?? -1) - (b.actualHours ?? -1);
            break;
          case "health":
          default:
            cmp = healthRank[a.health] - healthRank[b.health] || b.overdueTasks - a.overdueTasks;
            break;
        }
        return sortAsc ? cmp : -cmp;
      });
  }, [scopedProjects, healthFilter, statusFilter, search, sortKey, sortAsc]);

  const consolidatedDiagnostics = data?.diagnostics ?? [];
  const consolidatedNotes = data?.freshness.coverageNotes ?? [];
  const primaryDiagnostic = consolidatedDiagnostics[0] ?? null;
  const secondaryNotesCount = Math.max(0, consolidatedDiagnostics.length - (primaryDiagnostic ? 1 : 0)) +
    consolidatedNotes.length - (!primaryDiagnostic && consolidatedNotes.length > 0 ? 1 : 0);

  const badge = query.isPending && !data
    ? { label: "Loading Overview…", variant: "info" as const }
    : query.isError && !data
      ? { label: "Overview Load Error", variant: "error" as const }
      : freshnessBadge(data?.freshness.overallState ?? "missing");
  const kpis = data?.kpis;
  const activeDetail =
    detailProjectKey && detailQuery.data?.projectDetail?.project.projectKey === detailProjectKey
      ? detailQuery.data.projectDetail
      : null;

  return (
    <div className="space-y-4">
      {/* 1. Freshness & Period / Team Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-surface px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <Badge variant={badge.variant}>{badge.label}</Badge>
          <span className="text-muted-foreground">
            {query.isPending && !data
              ? "Retrieving synchronized projects, tasks, and workload status…"
              : query.isError && !data
                ? "Could not load overview dataset — retry or check diagnostics below."
                : (
                  <>
                    Klaarin Tasks synced: {data?.freshness.lastTaskSyncAt ? formatTimestampJakarta(data.freshness.lastTaskSyncAt) : "Not synced"}
                    {" · "}
                    Time/Workload synced: {data?.freshness.lastTimeSyncAt ? formatTimestampJakarta(data.freshness.lastTimeSyncAt) : "Not synced"}
                    {" · "}
                    Cutoff: {data?.period.cutoffDate ?? "None"} WIB
                  </>
                )}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void queryClient.invalidateQueries({ queryKey: ["overview-dashboard"] })} disabled={query.isFetching}>
            <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", query.isFetching && "animate-spin")} aria-hidden="true" />
            Refresh Overview
          </Button>
          {isAdmin ? (
            <Link href="/integration?tab=automation" className="text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground">
              Manage Sync
            </Link>
          ) : null}
        </div>
      </div>

      {query.error ? (
        <SectionMessage tone="warning" role="status" className="[&>div:last-child]:flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{query.error instanceof Error ? query.error.message : "Could not load management overview."}</span>
            <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      {(primaryDiagnostic || consolidatedNotes.length > 0) ? (
        <SectionMessage
          tone={primaryDiagnostic?.severity === "error" || primaryDiagnostic?.severity === "warning" ? "warning" : "info"}
          role="status"
          className="[&>div:last-child]:flex-1"
        >
          <div className="space-y-1.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {primaryDiagnostic ? (
                  <>
                    <strong>{primaryDiagnostic.title}:</strong> {primaryDiagnostic.detail}
                  </>
                ) : (
                  consolidatedNotes[0]
                )}
              </span>
              {primaryDiagnostic?.actionLabel ? (
                <Link
                  href={diagnosticHref(primaryDiagnostic.category, primaryDiagnostic.actionHref)}
                  className="shrink-0 font-medium underline underline-offset-2 hover:text-foreground"
                >
                  {primaryDiagnostic.actionLabel}
                </Link>
              ) : null}
            </div>
            {secondaryNotesCount > 0 ? (
              <details className="text-[11px] text-muted-foreground">
                <summary className="cursor-pointer font-medium text-foreground">
                  Additional coverage &amp; sync notes ({secondaryNotesCount})
                </summary>
                <ul className="mt-1.5 space-y-1">
                  {consolidatedDiagnostics.slice(1).map((diag, idx) => (
                    <li key={`${diag.category}-${idx}`} className="flex flex-wrap items-center justify-between gap-2">
                      <span><strong>{diag.title}:</strong> {diag.detail}</span>
                      {diag.actionLabel ? (
                        <Link
                          href={diagnosticHref(diag.category, diag.actionHref)}
                          className="underline underline-offset-2 hover:text-foreground"
                        >
                          {diag.actionLabel}
                        </Link>
                      ) : null}
                    </li>
                  ))}
                  {(primaryDiagnostic ? consolidatedNotes : consolidatedNotes.slice(1)).map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        </SectionMessage>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-surface p-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <div role="group" aria-label="Dashboard reporting granularity" className="inline-flex rounded-control border border-border bg-muted/40 p-0.5">
            {(["daily", "weekly", "monthly", "custom"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={mode === item}
                onClick={() => selectMode(item)}
                className={cn(
                  "rounded-control px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer",
                  mode === item ? "bg-selected-surface text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item}
              </button>
            ))}
          </div>

          {mode !== "custom" ? (
            <div className="flex items-center gap-1">
              <Button size="icon-sm" variant="outline" aria-label="Previous reporting period" onClick={() => stepPeriod(-1)}>
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <span className="min-w-28 px-2 text-center font-medium tabular-nums">
                {data?.period.label ?? (mode === "weekly" ? `W${weekBucket}` : from.slice(0, 7))}
              </span>
              <Button size="icon-sm" variant="outline" aria-label="Next reporting period" onClick={() => stepPeriod(1)}>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => selectMode(mode)}>Current</Button>
            </div>
          ) : null}

          {mode === "daily" ? (
            <Input aria-label="Overview date" type="date" className="h-8 w-36 text-xs" value={from} onChange={(e) => { setFrom(e.target.value); setTo(e.target.value); }} />
          ) : mode === "custom" ? (
            <div className="flex items-center gap-1.5">
              <Input aria-label="Overview start date" type="date" className="h-8 w-36 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
              <span>to</span>
              <Input aria-label="Overview end date" type="date" className="h-8 w-36 text-xs" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect aria-label="Filter dashboard by team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">Selected Teams (IT Default)</option>
            {(data?.options.teams ?? []).map((t) => (
              <option key={t.id} value={String(t.id)}>{t.name}{t.isSelected ? " ★" : ""}</option>
            ))}
          </NativeSelect>

          <NativeSelect
            aria-label="Project reporting scope"
            value={projectScope}
            onChange={(e) => {
              setProjectScope(e.target.value as DashboardProjectScope);
              setProjectFilter("all");
            }}
          >
            <option value="mapped">Scope: Mapped Projects ({mappedProjectsTotal})</option>
            <option value="fynflow">Scope: FynFlow Projects ({fynflowProjectsTotal})</option>
            <option value="all">Scope: All Eligible ({data?.projects.length ?? 0})</option>
          </NativeSelect>

          <NativeSelect aria-label="Filter dashboard by project" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
            <option value="all">All Projects in Scope</option>
            {scopedProjectOptions.map((p) => (
              <option key={p.key} value={p.key}>{p.label}{p.isMapped ? "" : " (Unmapped)"}</option>
            ))}
          </NativeSelect>

          <NativeSelect aria-label="Filter dashboard by assignee" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
            <option value="">All Assignees</option>
            {(data?.options.assignees ?? []).map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </NativeSelect>

          <NativeSelect aria-label="Upcoming deadline window" value={String(upcomingDays)} onChange={(e) => setUpcomingDays(Number(e.target.value))}>
            <option value="0">Due Today</option>
            <option value="3">Next 3 Days</option>
            <option value="7">Next 7 Days</option>
            <option value="14">Next 14 Days</option>
          </NativeSelect>
        </div>
      </div>

      {/* 2. Compact Management KPIs */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-md border border-border bg-surface p-3" title="Non-completed, non-on-hold workspace and mapped projects">
          <div className="text-[11px] font-medium text-muted-foreground">Active Projects</div>
          <div className="mt-1 text-lg font-semibold tabular-nums">{kpis ? kpis.activeProjectsCount : "—"}</div>
          <div className="text-[10px] text-muted-foreground tabular-nums">
            {kpis ? `${kpis.onTrackProjectsCount} on track` : query.isError ? "Request failed" : "Loading…"}
          </div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3" title="Deterministic health rule: At Risk (critical overdue/blocked) vs Needs Attention">
          <div className="text-[11px] font-medium text-muted-foreground">At Risk / Attention</div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {kpis ? `${kpis.atRiskProjectsCount} / ${kpis.attentionProjectsCount}` : "—"}
          </div>
          <div className="text-[10px] text-muted-foreground">Actionable project flags</div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3" title="Eligible Completed Tasks / Eligible Total Tasks (cancelled/deleted excluded)">
          <div className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            Task Completion <Info className="h-3 w-3" aria-hidden="true" />
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {kpis?.overallTaskCompletionPct !== null && kpis?.overallTaskCompletionPct !== undefined
              ? `${kpis.overallTaskCompletionPct.toFixed(1)}%`
              : "Not Available"}
          </div>
          <div className="text-[10px] text-muted-foreground tabular-nums">
            {kpis?.completedTasks !== null && kpis?.completedTasks !== undefined
              ? `${kpis.completedTasks} / ${kpis.totalEligibleTasks} eligible tasks`
              : "Tasks not synced"}
          </div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3" title="Unfinished tasks past Asia/Jakarta deadline vs upcoming window">
          <div className="text-[11px] font-medium text-muted-foreground">Overdue / Due Soon</div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {kpis?.overdueTasksCount !== null && kpis?.overdueTasksCount !== undefined
              ? `${kpis.overdueTasksCount} / ${kpis.upcomingDeadlinesCount ?? 0}`
              : "Not Available"}
          </div>
          <div className="text-[10px] text-muted-foreground">
            {kpis?.staleReviewTasksCount ?? 0} stale review items
          </div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3" title="Weighted team utilization: Actual Finalized Hours / Effective Capacity">
          <div className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            Actual Hours &amp; Util. <Info className="h-3 w-3" aria-hidden="true" />
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {kpis?.actualLoggedHours !== null && kpis?.actualLoggedHours !== undefined
              ? `${kpis.actualLoggedHours.toFixed(1)}h`
              : "Data Unavailable"}
          </div>
          <div className="text-[10px] text-muted-foreground tabular-nums">
            {kpis?.teamEffectiveCapacityHours === 0
              ? "Not Applicable"
              : kpis?.teamActualUtilizationPct !== null && kpis?.teamActualUtilizationPct !== undefined
                ? `${kpis.teamActualUtilizationPct.toFixed(1)}% of ${kpis.teamEffectiveCapacityHours?.toFixed(0)}h`
                : "Capacity pending"}
          </div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3" title="Phase 4B month-to-date target progress (default 70%)">
          <div className="text-[11px] font-medium text-muted-foreground">Target ({kpis?.monthlyTargetPct ?? 70}%) Progress</div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {kpis ? `${kpis.membersTargetAchievedCount + kpis.membersOnTrackCount} ok · ${kpis.membersBehindPaceCount} behind` : "—"}
          </div>
          <div className="text-[10px] text-muted-foreground">Through {data?.period.cutoffDate ?? "cutoff"} WIB</div>
        </div>
      </section>

      {/* 3. Project Health Table */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div>
              <CardTitle>Project Health Overview ({filteredProjects.length})</CardTitle>
              <p className="text-support text-muted-foreground">
                Showing {projectScope === "mapped" ? "approved mapped projects" : projectScope === "fynflow" ? "FynFlow workspace projects" : "all eligible projects"}. Team workload KPIs above always preserve workspace-wide utilization.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                aria-label="Search projects"
                placeholder="Search projects..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 w-44 text-xs"
              />
              <NativeSelect aria-label="Filter by project health" value={healthFilter} onChange={(e) => setHealthFilter(e.target.value as ProjectHealthStatus | "all")}>
                <option value="all">All Health</option>
                <option value="At Risk">At Risk</option>
                <option value="Needs Attention">Needs Attention</option>
                <option value="On Track">On Track</option>
                <option value="On Hold">On Hold</option>
                <option value="Completed">Completed</option>
                <option value="Data Unavailable">Data Unavailable</option>
              </NativeSelect>
              <NativeSelect aria-label="Filter by project status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">All Statuses</option>
                {projectStatuses.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </NativeSelect>
            </div>
          </div>
        </CardHeader>
        <TableViewport label="Project health summary table">
          <DataTable caption="Synchronized project health and completion metrics" className="min-w-[60rem]">
            <thead>
              <tr className="h-row border-b border-border bg-table-header text-table font-medium text-text-secondary">
                <th scope="col" className="px-3 py-2 text-left">
                  <button type="button" onClick={() => toggleSort("name")} className="inline-flex items-center gap-1 cursor-pointer">
                    Project <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-left">Status</th>
                <th scope="col" className="px-3 py-2 text-left">
                  <button type="button" onClick={() => toggleSort("health")} className="inline-flex items-center gap-1 cursor-pointer">
                    Health <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button type="button" onClick={() => toggleSort("completion")} className="inline-flex items-center gap-1 cursor-pointer">
                    Task Completion <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">Active / Done</th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button type="button" onClick={() => toggleSort("overdue")} className="inline-flex items-center gap-1 cursor-pointer">
                    Overdue <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">Upcoming</th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button type="button" onClick={() => toggleSort("actualHours")} className="inline-flex items-center gap-1 cursor-pointer">
                    Actual Hrs <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-left">Klaarin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {filteredProjects.map((proj) => (
                <tr key={proj.projectKey} className="h-row transition-colors hover:bg-table-row-hover">
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setDetailProjectKey(proj.projectKey)}
                      className="cursor-pointer rounded text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {proj.projectName}
                    </button>
                    <div className="text-[11px] text-muted-foreground">
                      {proj.projectCode}
                      {proj.externalProjectName && proj.externalProjectName !== proj.projectName ? ` · Klaarin: ${proj.externalProjectName}` : ""}
                      {!proj.isMapped ? " · Unmapped external" : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground capitalize">{proj.nativeProjectStatus}</td>
                  <td className="px-3 py-2">
                    <Badge variant={projectHealthVariant(proj.health)} title={proj.healthReasons.join(" ")}>
                      {proj.health}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {proj.taskCompletionPct !== null ? `${proj.taskCompletionPct.toFixed(1)}%` : "Not Available"}
                  </td>
                  <td className="px-3 py-2 text-right text-muted-foreground">
                    {proj.eligibleTotalTasks > 0 ? `${proj.activeTasks} / ${proj.completedTasks}` : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {proj.eligibleTotalTasks > 0 ? proj.overdueTasks : "—"}
                  </td>
                  <td className="px-3 py-2 text-right text-muted-foreground">
                    {proj.eligibleTotalTasks > 0 ? proj.upcomingDeadlines : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {proj.actualHours !== null ? `${proj.actualHours.toFixed(1)}h` : "Unavailable"}
                  </td>
                  <td className="px-3 py-2">
                    {proj.klaarinUrl ? (
                      <a href={proj.klaarinUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${proj.projectName} in Klaarin`} className="inline-flex items-center text-muted-foreground hover:text-foreground">
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    ) : "—"}
                  </td>
                </tr>
              ))}
              {query.isPending && !data ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-xs text-muted-foreground">
                    Loading workspace projects and task health…
                  </td>
                </tr>
              ) : query.isError && !data ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-xs text-status-warning-foreground">
                    Could not load project health overview. Check the diagnostic banner above or click Retry.
                  </td>
                </tr>
              ) : filteredProjects.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-xs text-muted-foreground">
                    {projectScope === "mapped" && mappedProjectsTotal === 0 && fynflowProjectsTotal > 0 ? (
                      <div className="space-y-2">
                        <p>No approved Klaarin project mappings yet.</p>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <Button size="xs" variant="outline" onClick={() => setProjectScope("fynflow")}>
                            View FynFlow Projects ({fynflowProjectsTotal})
                          </Button>
                          {isAdmin ? (
                            <Link href="/integration?tab=projects" className="font-medium text-link underline underline-offset-2">
                              Manage Mappings
                            </Link>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      "No matching projects found for this filter."
                    )}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </DataTable>
        </TableViewport>
      </Card>

      {/* 4. Requires Attention & 5. Actionable Deadlines/Bottlenecks */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Requires Attention ({data?.attentionItems.length ?? 0})</CardTitle>
              <p className="text-support text-muted-foreground">Prioritized deterministic alerts derived from deadlines, bottlenecks, utilization pace, and sync health.</p>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {(data?.attentionItems ?? []).map((item) => (
              <div key={item.id} className="rounded-panel border border-border p-3 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant={item.severity === "high" ? "error" : item.severity === "medium" ? "warning" : "neutral"}>
                      {item.severity}
                    </Badge>
                    <span className="font-semibold text-foreground">{item.entityName}</span>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">{item.metricLabel}</span>
                </div>
                <p className="text-muted-foreground">{item.reason}</p>
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                  <span className="text-foreground/80">Next: {item.recommendedFollowUp}</span>
                  <Link href={item.href} className="shrink-0 font-medium underline underline-offset-2 text-muted-foreground hover:text-foreground">
                    Open
                  </Link>
                </div>
              </div>
            ))}
            {data && data.attentionItems.length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">No active attention flags detected for the current scope.</p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 w-full">
              <div>
                <CardTitle>Deadlines &amp; Stale Activity</CardTitle>
                <p className="text-support text-muted-foreground">
                  {queueTab === "review"
                    ? "Tasks in review/blocked status measured by days since Last Updated (updatedAt)."
                    : `Respects Asia/Jakarta calendar dates (today = ${todayWib}).`}
                </p>
              </div>
              <div className="inline-flex rounded-control border border-border bg-muted/40 p-0.5 text-xs">
                <button type="button" onClick={() => setQueueTab("overdue")} className={cn("rounded-control px-2 py-1 font-medium cursor-pointer", queueTab === "overdue" ? "bg-selected-surface text-foreground" : "text-muted-foreground")}>
                  Overdue ({data?.overdueTasks.length ?? 0})
                </button>
                <button type="button" onClick={() => setQueueTab("upcoming")} className={cn("rounded-control px-2 py-1 font-medium cursor-pointer", queueTab === "upcoming" ? "bg-selected-surface text-foreground" : "text-muted-foreground")}>
                  Due Soon ({data?.upcomingDeadlines.length ?? 0})
                </button>
                <button type="button" onClick={() => setQueueTab("review")} className={cn("rounded-control px-2 py-1 font-medium cursor-pointer", queueTab === "review" ? "bg-selected-surface text-foreground" : "text-muted-foreground")}>
                  Stale Review ({data?.reviewBottlenecks.length ?? 0})
                </button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="max-h-96 space-y-2 overflow-y-auto text-xs">
            {(queueTab === "overdue"
              ? data?.overdueTasks ?? []
              : queueTab === "upcoming"
                ? data?.upcomingDeadlines ?? []
                : data?.reviewBottlenecks ?? []
            ).slice(0, 20).map((t) => (
              <div key={t.externalTaskId} className="flex items-start justify-between gap-2 rounded border border-border p-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{t.title}</span>
                    <Badge variant={queueTab === "overdue" ? "error" : queueTab === "review" ? "warning" : "info"}>
                      {queueTab === "overdue"
                        ? `${t.overdueDays}d · ${t.overdueSeverity}`
                        : queueTab === "upcoming"
                          ? (t.remainingDays === 0 ? "Due Today" : `${t.remainingDays}d left`)
                          : `Updated ${t.daysSinceLastUpdate}d ago`}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {t.projectName} · {t.assigneeName ?? "Unassigned"} · {t.status}
                    {t.deadline ? ` · Due ${t.deadline}` : ""}
                    {t.estimatedHours !== null ? ` · Est ${t.estimatedHours.toFixed(1)}h` : ""}
                  </p>
                </div>
                {t.url ? (
                  <a href={t.url} target="_blank" rel="noopener noreferrer" aria-label={`Open task ${t.externalTaskId} in Klaarin`} className="shrink-0 text-muted-foreground hover:text-foreground">
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            ))}
            {data && (
              queueTab === "overdue" ? data.overdueTasks : queueTab === "upcoming" ? data.upcomingDeadlines : data.reviewBottlenecks
            ).length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">No items in this queue for the selected scope.</p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* 6. Working Hours by Project & 7. Team Workload Risk Summary */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Working Hours by Project</CardTitle>
              <p className="text-support text-muted-foreground">Actual logged hours deduplicated per entry; unmapped external Klaarin work grouped distinctly.</p>
            </div>
          </CardHeader>
          <TableViewport label="Working hours by project">
            <DataTable caption="Actual hours and team share by project">
              <thead>
                <tr className="h-row border-b border-border bg-table-header text-table font-medium text-text-secondary">
                  <th scope="col" className="px-3 py-2 text-left">Project</th>
                  <th scope="col" className="px-3 py-2 text-right">Actual Hrs</th>
                  <th scope="col" className="px-3 py-2 text-right">Share</th>
                  <th scope="col" className="px-3 py-2 text-right">Estimated</th>
                  <th scope="col" className="px-3 py-2 text-right">Members</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {(data?.projectHours ?? []).map((ph) => (
                  <tr key={ph.projectKey} className="h-row">
                    <td className="px-3 py-2">
                      <span className="font-medium">{ph.projectName}</span>
                      {!ph.isMapped ? <span className="ml-1.5 text-[10px] text-muted-foreground">(Unmapped external)</span> : null}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">
                      {ph.actualHours !== null ? `${ph.actualHours.toFixed(1)}h` : "Unavailable"}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {ph.shareOfTeamHoursPct !== null ? `${ph.shareOfTeamHoursPct.toFixed(1)}%` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {ph.estimatedHours !== null ? `${ph.estimatedHours.toFixed(1)}h` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right">{ph.contributingMemberCount}</td>
                  </tr>
                ))}
                {!data?.projectHours.length ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center text-xs text-muted-foreground">No project working hours synchronized for this period.</td>
                  </tr>
                ) : null}
              </tbody>
            </DataTable>
          </TableViewport>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between w-full">
              <div>
                <CardTitle>Team Workload Risk Overview</CardTitle>
                <p className="text-support text-muted-foreground">Reuses Phase 4B actual vs. capacity formulas without duplicate math.</p>
              </div>
              <Link href="/workload" className="text-xs font-medium underline underline-offset-2 text-muted-foreground hover:text-foreground">
                Open Team Workload
              </Link>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {(data?.workloadMembers ?? []).map((m) => (
              <div key={m.externalUserId} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border px-3 py-2">
                <div>
                  <span className="font-medium text-foreground">{m.displayName}</span>
                  <span className="ml-2 text-[11px] text-muted-foreground tabular-nums">
                    Act: {m.actualPeriodHours !== null ? `${m.actualPeriodHours.toFixed(1)}h` : "Unavailable"} ·
                    Est: {m.estimatedAssignedHours !== null ? `${m.estimatedAssignedHours.toFixed(1)}h` : "Unest."}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Badge variant={m.progressStatus === "Target Achieved" ? "success" : m.progressStatus === "On Track" ? "info" : m.progressStatus === "Behind Target Pace" ? "warning" : "neutral"}>
                    {m.progressStatus}
                  </Badge>
                  {m.risks.overallocated ? <Badge variant="error">Overallocated</Badge> : null}
                  {m.risks.missingTimeLogs ? <Badge variant="neutral">Missing Logs</Badge> : null}
                </div>
              </div>
            ))}
            {!data?.workloadMembers.length ? (
              <p className="py-4 text-center text-muted-foreground">Synchronize teams and workload in Integration Center to populate member risks.</p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* 8. Focused Operational Trend */}
      {data && data.dailyTrend.length > 0 ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Actual Daily Logged Hours vs. Target Pace (Asia/Jakarta)</CardTitle>
              <p className="text-support text-muted-foreground">{data.freshness.historicalLimitationNote}</p>
            </div>
          </CardHeader>
          <CardContent>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.dailyTrend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} tickLine={false} />
                  <YAxis unit="h" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
                  <RechartsTooltip contentStyle={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", fontSize: "12px" }} />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Bar dataKey="actualHours" name="Actual Hours" fill="#dc2626" maxBarSize={22} />
                  <Line type="monotone" dataKey="targetPaceHours" name="Target Pace" stroke="#16a34a" dot={false} strokeWidth={1.5} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {detailProjectKey ? (
        <ProjectDetailDrawer
          open
          detail={activeDetail}
          loading={detailQuery.isFetching}
          error={detailQuery.error instanceof Error ? detailQuery.error.message : null}
          periodLabel={data?.period.label ?? ""}
          onRetry={() => void detailQuery.refetch()}
          onClose={() => setDetailProjectKey(null)}
        />
      ) : null}
    </div>
  );
}
