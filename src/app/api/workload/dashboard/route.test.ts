import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: mocks.admin,
}));

const url = "https://fynflow.example.test/api/workload/dashboard";
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

it("enforces active authentication and validates date parameters", async () => {
  mocks.auth.mockResolvedValue({ ok: false, status: 401, error: "Authentication required." });
  expect((await GET(new NextRequest(url))).status).toBe(401);

  mocks.auth.mockResolvedValue({ ok: true, user: { id: "viewer-1", role: "management_viewer" } });
  const badDates = await GET(new NextRequest(`${url}?mode=custom&from=2026-12-20&to=2026-12-10`));
  expect(badDates.status).toBe(400);
  expect(mocks.admin).not.toHaveBeenCalled();
});

it("serves bounded server-side Klaarin workload aggregation and drilldown for authorized viewers", async () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "pm-1", role: "project_manager" } });

  const tableResponses: Record<string, unknown> = {
    workspace_settings: { data: { settings: { workingCapacity: { workingDays: [1, 2, 3, 4, 5], monthlyTargetPct: 75 } } }, error: null },
    klaarin_mcp_connection: { data: { expires_at: new Date(Date.now() + 3_600_000).toISOString(), checks: [{ error: null }], last_success: { workspaceId: "cmp0x0j9s0002x8r21uuynchk", refreshCapable: true } }, error: null },
    klaarin_teams: { data: [{ workspace_id: "cmp0x0j9s0002x8r21uuynchk", external_team_id: 10, name: "IT", parent_team_id: null, is_selected: true, external_created_at: null, external_updated_at: null, last_synced_at: "2026-12-10T10:00:00Z" }], error: null },
    klaarin_team_members: { data: [{ external_user_id: "u1", display_name: "Dina Putri", workspace_role: "member", is_active: true, last_synced_at: "2026-12-10T10:00:00Z" }], error: null },
    klaarin_team_memberships: { data: [{ external_team_id: 10, external_user_id: "u1" }], error: null },
    klaarin_time_entries: { data: [{ external_entry_id: 500, external_user_id: "u1", external_task_id: 12, external_project_id: 8, project_id: "p1", start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T09:00:00Z", duration_seconds: 25200, is_running: false, task_is_archived: false }], error: null },
    klaarin_workload_snapshots: { data: [{ external_user_id: "u1", display_name: "Dina Putri", workspace_role: "member", period_mode: "monthly", period_from: "2026-12-01", period_to: "2026-12-31", external_project_id: 0, task_count: 1, todo_hours: 0, in_progress_hours: 7, internal_review_hours: 0, client_review_hours: 0, completed_hours: 0, active_hours: 7, remaining_hours: 0, total_capacity_hours: 140, utilization_percentage: 5, unavailable_reason: null, working_hours_per_day: 7, working_days_per_month: 20, total_monthly_hours: 140, time_data_available: true, retrieved_at: "2026-12-10T10:00:00Z" }], error: null },
    klaarin_calendar_holidays: { data: [], error: null },
    klaarin_task_directory: { data: [{ external_task_id: 12, external_project_id: 8, project_id: "p1", payload: { assignee: { id: "u1" }, name: "API Audit", status: "in_progress", startDate: "2026-12-01", deadline: "2026-12-15", customEstimatedHours: "10", url: "https://klaarin.com/tasks/12" } }], error: null },
    klaarin_task_project_links: { data: [{ project_id: "p1", external_project_id: 8, external_project_name: "Portal" }], error: null },
    projects: { data: [{ id: "p1", code: "PRT", name: "Portal" }], error: null },
    klaarin_workload_sync_runs: { data: [{ sync_kind: "time_logs", status: "succeeded", finished_at: "2026-12-10T10:00:00Z", lease_until: "2026-12-10T10:01:30Z" }], error: null },
  };

  mocks.admin.mockReturnValue({
    from: vi.fn((table: string) => {
      const resolved = tableResponses[table];
      const chain: Record<string, unknown> = {
        then: (resolve: (val: unknown) => void) => Promise.resolve(resolved).then(resolve),
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        not: () => chain,
        lte: () => chain,
        gte: () => chain,
        or: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => Promise.resolve(resolved),
      };
      return chain;
    }),
  });

  const res = await GET(new NextRequest(`${url}?mode=monthly&from=2026-12-01&to=2026-12-31&memberId=u1`));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.targetConfig.monthlyTargetPct).toBe(75);
  expect(body.members).toHaveLength(1);
  expect(body.members[0]).toMatchObject({
    externalUserId: "u1",
    actualMonthHours: 7,
    estimatedAssignedHours: 10,
    effectivePeriodCapacityHours: 140,
  });
  expect(body.drilldown.tasks[0]).toMatchObject({
    externalTaskId: 12,
    name: "API Audit",
    actualHoursInPeriod: 7,
  });
  expect(JSON.stringify(body)).not.toContain("sb_secret_fixture");
});

it("classifies missing Phase 4A tables explicitly instead of a generic storage failure", async () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "pm-1", role: "project_manager" } });

  const missing: Record<string, unknown> = {
    workspace_settings: { data: null, error: null },
    klaarin_mcp_connection: { data: null, error: null },
    klaarin_teams: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_teams" does not exist' } },
    klaarin_team_members: { data: [], error: null },
    klaarin_team_memberships: { data: [], error: null },
    klaarin_time_entries: { data: [], error: null },
    klaarin_workload_snapshots: { data: [], error: null },
    klaarin_calendar_holidays: { data: [], error: null },
    klaarin_task_directory: { data: [], error: null },
    klaarin_task_project_links: { data: [], error: null },
    projects: { data: [], error: null },
    klaarin_workload_sync_runs: { data: [], error: null },
  };

  mocks.admin.mockReturnValue({
    from: vi.fn((table: string) => {
      const resolved = missing[table];
      const chain: Record<string, unknown> = {
        then: (resolve: (val: unknown) => void) => Promise.resolve(resolved).then(resolve),
        select: () => chain, eq: () => chain, is: () => chain, not: () => chain,
        lte: () => chain, gte: () => chain, or: () => chain, order: () => chain, limit: () => chain,
        maybeSingle: () => Promise.resolve(resolved),
      };
      return chain;
    }),
  });

  const res = await GET(new NextRequest(`${url}?mode=monthly&from=2026-12-01&to=2026-12-31`));
  expect(res.status).toBe(503);
  const body = await res.json();
  expect(body.code).toBe("workload_migration_missing");
});
