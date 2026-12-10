import type React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ManagementOverviewDashboard } from "./management-overview-dashboard";
import { ProjectDetailDrawer } from "./project-detail-drawer";
import { computeManagementOverview } from "@/lib/calculations/management-overview";

vi.mock("@/hooks/use-auth-context", () => ({
  useAuthSession: () => ({ effectiveRole: "administrator", supabaseConfigured: true }),
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));

function buildOverviewFixture() {
  return computeManagementOverview({
    projects: [
      { id: "p-active", code: "ACT", name: "Active Portal", status: "active", is_archived: false, sync_start_date: null, last_updated_at: "2026-12-10T00:00:00Z" },
      { id: "p-unmapped", code: "UNM", name: "Manual Only Project", status: "active", is_archived: false, sync_start_date: null, last_updated_at: "2026-12-10T00:00:00Z" },
    ],
    lastTaskSyncAt: "2026-12-10T09:00:00Z",
    latestScheduledSyncStatus: "succeeded",
    requiresReauthorization: false,
    upcomingDays: 7,
    reviewStaleDays: 3,
    referenceTodayWib: "2026-12-10",
    projectDetailId: "local:p-active",
    workloadInput: {
      mode: "monthly",
      periodFrom: "2026-12-01",
      periodTo: "2026-12-31",
      monthFrom: "2026-12-01",
      monthTo: "2026-12-31",
      cutoffDate: "2026-12-10",
      weekBucket: null,
      periodLabel: "2026-12",
      teamIdFilter: null,
      memberIdFilter: null,
      projectFilter: "all",
      monthlyTargetPct: 70,
      underallocatedThresholdPct: 50,
      workingDays: [1, 2, 3, 4, 5],
      klaarinConnected: true,
      teams: [{ workspace_id: "w1", external_team_id: 10, name: "IT Team", parent_team_id: null, is_selected: true, external_created_at: null, external_updated_at: null, last_synced_at: "2026-12-10T09:00:00Z" }],
      members: [{ external_user_id: "u1", display_name: "Dina Putri", workspace_role: "developer", is_active: true, last_synced_at: "2026-12-10T09:00:00Z" }],
      memberships: [{ external_team_id: 10, external_user_id: "u1" }],
      timeEntries: [{
        external_entry_id: 1, external_user_id: "u1", external_task_id: 55, external_project_id: 8, project_id: "p-active",
        start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T08:00:00Z", duration_seconds: 21_600,
        is_running: false, task_is_archived: false,
      }],
      snapshots: [{
        external_user_id: "u1", display_name: "Dina Putri", workspace_role: "developer", period_mode: "monthly",
        period_from: "2026-12-01", period_to: "2026-12-31", external_project_id: 0, task_count: 2,
        todo_hours: 0, in_progress_hours: 8, internal_review_hours: 6, client_review_hours: 0, completed_hours: 8,
        active_hours: 14, remaining_hours: 10, total_capacity_hours: 176, utilization_percentage: 20,
        unavailable_reason: null, working_hours_per_day: 8, working_days_per_month: 22, total_monthly_hours: 176,
        time_data_available: true, retrieved_at: "2026-12-10T09:00:00Z",
      }],
      holidays: [],
      tasks: [
        {
          external_task_id: 55, external_project_id: 8, project_id: "p-active",
          payload: {
            assignee: { id: "u1" }, name: "Fix Critical Auth", status: "in_progress",
            deadline: "2026-12-01", updatedAt: "2026-12-09T09:00:00Z", customEstimatedHours: "6",
            url: "https://klaarin.com/tasks/55",
          },
        },
        {
          external_task_id: 56, external_project_id: 8, project_id: "p-active",
          payload: {
            assignee: { id: "u1" }, name: "API Contract Review", status: "client_review",
            deadline: "2026-12-14", updatedAt: "2026-12-05T09:00:00Z", customEstimatedHours: "4",
          },
        },
      ],
      projectLinks: [{ project_id: "p-active", external_project_id: 8, external_project_name: "Active Portal", localName: "Active Portal", localCode: "ACT" }],
      freshness: {
        lastTeamSyncAt: "2026-12-10T09:00:00Z",
        lastTimeSyncAt: "2026-12-10T09:00:00Z",
        lastWorkloadSyncAt: "2026-12-10T09:00:00Z",
        lastCalendarSyncAt: "2026-12-10T09:00:00Z",
        referenceNowMs: Date.parse("2026-12-10T12:00:00Z"),
      },
    },
  });
}

describe("Phase 6A Management Overview UI & Project Detail Drawer", () => {
  it("renders mapped projects by default while showing FynFlow projects in FynFlow scope and keeping team workload intact", () => {
    const queryClient = new QueryClient();
    const overview = buildOverviewFixture();
    queryClient.setDefaultOptions({ queries: { initialData: overview } });

    const mappedDefaultHtml = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <ManagementOverviewDashboard />
      </QueryClientProvider>,
    );

    expect(mappedDefaultHtml).toContain("Active Projects");
    expect(mappedDefaultHtml).toContain("Projects Requiring Attention");
    expect(mappedDefaultHtml).toContain("Team Utilization");
    expect(mappedDefaultHtml).toContain("Actual Logged Hours");
    expect(mappedDefaultHtml).toContain("Project Health Overview");
    expect(mappedDefaultHtml).toContain("Team Workload Overview");
    expect(mappedDefaultHtml).toContain("View Team Workload");
    expect(mappedDefaultHtml).toContain("Project Overview (1)");
    expect(mappedDefaultHtml).toContain("Active Portal");
    expect(mappedDefaultHtml).toContain("At Risk");
    expect(mappedDefaultHtml).toContain("Requires Attention");
    expect(mappedDefaultHtml).toContain("Fix Critical Auth");
    expect(mappedDefaultHtml).toContain("Working Hours by Project");
    expect(mappedDefaultHtml).toContain("6.0h");
    expect(mappedDefaultHtml).toContain("Actual Daily Logged Hours vs. Target Pace");

    const fynflowScopeHtml = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <ManagementOverviewDashboard initialProjectScope="fynflow" />
      </QueryClientProvider>,
    );
    expect(fynflowScopeHtml).toContain("Project Overview (2)");
    expect(fynflowScopeHtml).toContain("Active Portal");
    expect(fynflowScopeHtml).toContain("Manual Only Project");
    expect(fynflowScopeHtml).toContain("Data Unavailable");
    expect(fynflowScopeHtml).toContain("Not Available");
  });

  it("does not open ProjectDetailDrawer on initial mount when detail query is disabled, and renders error + diagnostics cleanly", () => {
    const queryClient = new QueryClient();
    const overview = buildOverviewFixture();
    queryClient.setQueryData(
      ["overview-dashboard", "monthly", overview.period.from, overview.period.to, 2, "", "all", "", 7],
      overview,
    );
    queryClient.setQueryData(
      ["overview-dashboard", "monthly", overview.period.from, overview.period.to, 1, "", "all", "", 7],
      overview,
    );

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <ManagementOverviewDashboard />
      </QueryClientProvider>,
    );
    expect(html).not.toContain("Loading project details");
    expect(html).not.toContain("role=\"dialog\"");

    const errorHtml = renderToStaticMarkup(
      <ProjectDetailDrawer
        open
        detail={null}
        loading={false}
        error="Project details request failed cleanly"
        periodLabel="2026-12"
        onRetry={() => {}}
        onClose={() => {}}
      />,
    );
    expect(errorHtml).toContain("Project details request failed cleanly");
    expect(errorHtml).toContain(">Retry<");
    expect(errorHtml).toContain(">Close<");
  });

  it("renders closed ProjectDetailDrawer cleanly when detail is null", () => {
    const html = renderToStaticMarkup(
      <ProjectDetailDrawer
        detail={null}
        loading={false}
        error={null}
        periodLabel="2026-12"
        onClose={() => {}}
      />,
    );
    expect(html).toBe("");
  });
});
