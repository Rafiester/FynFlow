import type React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { KlaarinWorkloadDashboard } from "./klaarin-workload-dashboard";
import { MemberDrilldownDrawer } from "./member-drilldown-drawer";
import { computeKlaarinWorkloadDashboard } from "@/lib/calculations/klaarin-workload-dashboard";

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/hooks/use-auth-context", () => ({
  useAuthSession: () => ({ effectiveRole: "administrator", supabaseConfigured: true }),
}));

vi.mock("@/hooks/use-reporting-store", () => ({
  useReportingStore: () => ({
    dataset: { settings: { workingCapacity: { monthlyTargetPct: 70 } } },
    updateSettings: vi.fn(),
  }),
}));

function buildFixture(mode: "monthly" | "daily" = "monthly") {
  return computeKlaarinWorkloadDashboard({
    mode,
    periodFrom: mode === "daily" ? "2026-12-25" : "2026-12-01",
    periodTo: mode === "daily" ? "2026-12-25" : "2026-12-31",
    monthFrom: "2026-12-01",
    monthTo: "2026-12-31",
    cutoffDate: "2026-12-10",
    weekBucket: null,
    periodLabel: mode === "daily" ? "2026-12-25" : "2026-12",
    teamIdFilter: null,
    memberIdFilter: "u1",
    projectFilter: "all",
    drilldownMemberId: "u1",
    monthlyTargetPct: 70,
    klaarinConnected: true,
    teams: [{ workspace_id: "w1", external_team_id: 10, name: "IT Team", parent_team_id: null, is_selected: true, external_created_at: null, external_updated_at: null, last_synced_at: "2026-12-10T10:00:00Z" }],
    members: [
      { external_user_id: "u1", display_name: "Dina Putri", workspace_role: "developer", is_active: true, last_synced_at: "2026-12-10T10:00:00Z" },
      { external_user_id: "u2", display_name: "Budi", workspace_role: "developer", is_active: true, last_synced_at: "2026-12-10T10:00:00Z" },
    ],
    memberships: [
      { external_team_id: 10, external_user_id: "u1" },
      { external_team_id: 10, external_user_id: "u2" },
    ],
    timeEntries: [{
      external_entry_id: 100, external_user_id: "u1", external_task_id: 55, external_project_id: 8, project_id: "p1",
      start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T09:00:00Z", duration_seconds: 56 * 3600,
      is_running: false, task_is_archived: false,
    }],
    snapshots: [{
      external_user_id: "u1", display_name: "Dina Putri", workspace_role: "developer", period_mode: "monthly",
      period_from: "2026-12-01", period_to: "2026-12-31", external_project_id: 0, task_count: 2,
      todo_hours: 4, in_progress_hours: 8, internal_review_hours: 0, client_review_hours: 0, completed_hours: 7,
      active_hours: 12, remaining_hours: 12, total_capacity_hours: 176, utilization_percentage: 8,
      unavailable_reason: null, working_hours_per_day: 8, working_days_per_month: 22, total_monthly_hours: 176,
      time_data_available: true, retrieved_at: "2026-12-10T10:00:00Z",
    }],
    holidays: [{ holiday_date: "2026-12-25", name: "Christmas Day", external_holiday_id: "h1", last_synced_at: "2026-12-10T10:00:00Z" }],
    tasks: [
      {
        external_task_id: 55, external_project_id: 8, project_id: "p1",
        payload: {
          assignee: { id: "u1" }, name: "Build Workload API", status: "in_progress",
          startDate: "2026-12-01", deadline: "2026-12-10", customEstimatedHours: "14", url: "https://klaarin.com/tasks/55",
        },
      },
      {
        external_task_id: 56, external_project_id: 8, project_id: "p1",
        payload: {
          assignee: { id: "u1" }, name: "Unestimated Task", status: "todo",
          startDate: "2026-12-02", deadline: "2026-12-12", customEstimatedHours: null,
        },
      },
    ],
    projectLinks: [{ project_id: "p1", external_project_id: 8, external_project_name: "Core Web", localName: "Core Web", localCode: "CW" }],
    freshness: {
      lastTeamSyncAt: "2026-12-10T10:00:00Z",
      lastTimeSyncAt: "2026-12-10T10:00:00Z",
      lastWorkloadSyncAt: "2026-12-10T10:00:00Z",
      lastCalendarSyncAt: "2026-12-10T10:00:00Z",
    },
  });
}

describe("Phase 4B workload dashboard and drilldown UI rendering", () => {
  it("renders period controls, filters, target bar, and member rows without fake zeroes", () => {
    const queryClient = new QueryClient();
    const dashboard = buildFixture("monthly");
    const today = new Date();
    const y = today.getUTCFullYear();
    const m = today.getUTCMonth() + 1;
    const from = `${y}-${String(m).padStart(2, "0")}-01`;
    const to = `${y}-${String(m).padStart(2, "0")}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
    queryClient.setQueryData(["workload-dashboard", "monthly", from, to, 1, "", "", "all"], dashboard);

    // Pre-populate any month key match cleanly with defaults
    queryClient.setDefaultOptions({ queries: { initialData: dashboard } });

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <KlaarinWorkloadDashboard />
      </QueryClientProvider>,
    );

    expect(html).not.toContain("Loading member workload");
    expect(html).toContain("Klaarin Connected");
    expect(html).toContain("daily");
    expect(html).toContain("weekly");
    expect(html).toContain("monthly");
    expect(html).toContain("custom");
    expect(html).toContain("Filter by team");
    expect(html).toContain("Filter by member");
    expect(html).toContain("Filter by project");
    expect(html).toContain("Monthly utilization target percentage");
    expect(html).toContain("Dina Putri");
    expect(html).toContain("role=\"progressbar\"");
    expect(html).toContain("56.0h");
    expect(html).toContain("67.2h");
    expect(html).toContain("Exp 44.8h");
    expect(html).toContain("Missing Est.");
    expect(html).toContain("On Track");
  });

  it("renders separate actual, estimated, target pace, and empty drilldown state cleanly", () => {
    const dashboard = buildFixture("monthly");
    expect(dashboard.drilldown?.member.displayName).toBe("Dina Putri");
    expect(dashboard.drilldown?.tasks).toHaveLength(2);
    expect(dashboard.drilldown?.member.unestimatedTaskCount).toBe(1);
    const htmlWithoutDefault = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <KlaarinWorkloadDashboard />
      </QueryClientProvider>,
    );
    expect(htmlWithoutDefault).not.toContain("Loading member workload");
    expect(htmlWithoutDefault).not.toContain("role=\"dialog\"");

    const closedHtml = renderToStaticMarkup(
      <MemberDrilldownDrawer
        drilldown={null}
        loading={false}
        error={null}
        periodLabel="2026-12"
        monthlyTargetPct={70}
        isProjectFiltered={false}
        onClose={() => {}}
      />,
    );
    expect(closedHtml).toBe("");
  });
});
