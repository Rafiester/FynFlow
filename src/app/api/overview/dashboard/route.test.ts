import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: mocks.admin,
}));

const url = "https://fynflow.example.test/api/overview/dashboard";
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

it("enforces authentication and rejects invalid overview date filters", async () => {
  mocks.auth.mockResolvedValue({ ok: false, status: 401, error: "Authentication required." });
  expect((await GET(new NextRequest(url))).status).toBe(401);

  mocks.auth.mockResolvedValue({ ok: true, user: { id: "viewer-1", role: "management_viewer" } });
  const bad = await GET(new NextRequest(`${url}?mode=custom&from=2026-12-20&to=2026-12-01`));
  expect(bad.status).toBe(400);
});

it("returns management KPIs, health classifications, and project drilldown safely for authorized users", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T03:00:00Z"));
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 8).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "pm-1", role: "project_manager" } });

  const tables: Record<string, unknown> = {
    workspace_settings: { data: { settings: { workingCapacity: { workingDays: [1, 2, 3, 4, 5], monthlyTargetPct: 70 } } }, error: null },
    klaarin_mcp_connection: { data: { expires_at: new Date(Date.now() + 3_600_000).toISOString(), checks: [{ error: null }], last_success: { workspaceId: "cmp0x0j9s0002x8r21uuynchk", refreshCapable: true } }, error: null },
    projects: { data: [{ id: "p1", code: "CW", name: "Core Web", status: "active", is_archived: false, sync_start_date: null, last_updated_at: "2026-12-10T00:00:00Z" }], error: null },
    klaarin_task_project_links: { data: [{ project_id: "p1", external_project_id: 8, external_project_name: "Core Web" }], error: null },
    klaarin_task_directory: { data: [{ external_task_id: 55, external_project_id: 8, project_id: "p1", payload: { assignee: { id: "u1" }, name: "Build API", status: "in_progress", deadline: "2026-12-28", updatedAt: "2026-12-10T02:00:00Z", customEstimatedHours: "12" } }], error: null },
    klaarin_task_sync_runs: { data: { finished_at: new Date().toISOString() }, error: null },
    klaarin_teams: { data: [{ workspace_id: "cmp0x0j9s0002x8r21uuynchk", external_team_id: 10, name: "IT", parent_team_id: null, is_selected: true, external_created_at: null, external_updated_at: null, last_synced_at: new Date().toISOString() }], error: null },
    klaarin_team_members: { data: [{ external_user_id: "u1", display_name: "Dina", workspace_role: "member", is_active: true, last_synced_at: new Date().toISOString() }], error: null },
    klaarin_team_memberships: { data: [{ external_team_id: 10, external_user_id: "u1" }], error: null },
    klaarin_time_entries: { data: [{ external_entry_id: 301, external_user_id: "u1", external_task_id: 55, external_project_id: 8, project_id: "p1", start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T08:00:00Z", duration_seconds: 21_600, is_running: false, task_is_archived: false }], error: null },
    klaarin_workload_snapshots: { data: [{ external_user_id: "u1", display_name: "Dina", workspace_role: "member", period_mode: "monthly", period_from: "2026-12-01", period_to: "2026-12-31", external_project_id: 0, task_count: 1, todo_hours: 0, in_progress_hours: 6, internal_review_hours: 0, client_review_hours: 0, completed_hours: 0, active_hours: 6, remaining_hours: 6, total_capacity_hours: 160, utilization_percentage: 4, unavailable_reason: null, working_hours_per_day: 8, working_days_per_month: 20, total_monthly_hours: 160, time_data_available: true, retrieved_at: new Date().toISOString() }], error: null },
    klaarin_calendar_holidays: { data: [], error: null },
    klaarin_workload_sync_runs: { data: [{ sync_kind: "time_logs", status: "succeeded", finished_at: new Date().toISOString() }], error: null },
    klaarin_scheduled_sync_runs: { data: { status: "succeeded" }, error: null },
  };

  mocks.admin.mockReturnValue({
    from: vi.fn((table: string) => {
      const resolved = tables[table];
      const chain: Record<string, unknown> = {
        then: (resolve: (val: unknown) => void) => Promise.resolve(resolved).then(resolve),
        select: () => chain, eq: () => chain, is: () => chain, not: () => chain,
        lte: () => chain, gte: () => chain, or: () => chain, order: () => chain, limit: () => chain,
        maybeSingle: () => Promise.resolve(resolved),
      };
      return chain;
    }),
  });

  const res = await GET(new NextRequest(`${url}?mode=monthly&from=2026-12-01&to=2026-12-31&projectDetailId=local:p1`));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.kpis).toMatchObject({ activeProjectsCount: 1, totalEligibleTasks: 1, actualLoggedHours: 6 });
  expect(body.projects[0]).toMatchObject({ projectId: "p1", health: "On Track" });
  expect(body.projectDetail.project.projectName).toBe("Core Web");
  expect(JSON.stringify(body)).not.toContain("sb_secret_fixture");
});

it("degrades gracefully with partial project health and diagnostics when Phase 4A migration is missing, and fails closed if core projects query fails", async () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 8).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "pm-1", role: "project_manager" } });

  const tablesPartial: Record<string, unknown> = {
    workspace_settings: { data: { settings: {} }, error: null },
    klaarin_mcp_connection: { data: { expires_at: new Date(Date.now() + 3_600_000).toISOString(), checks: [{ error: null }], last_success: { workspaceId: "cmp0x0j9s0002x8r21uuynchk", taskAccess: true, grantedScopes: ["profile:read", "projects:read", "tasks:read"] } }, error: null },
    projects: { data: [{ id: "p-excel", code: "SIS", name: "Suzuki Web Maintenance", status: "active", is_archived: false, sync_start_date: null, last_updated_at: "2026-12-10T00:00:00Z" }], error: null },
    klaarin_task_project_links: { data: [], error: null },
    klaarin_task_directory: { data: [], error: null },
    klaarin_task_sync_runs: { data: null, error: null },
    klaarin_teams: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_teams" does not exist' } },
    klaarin_team_members: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_team_members" does not exist' } },
    klaarin_team_memberships: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_team_memberships" does not exist' } },
    klaarin_time_entries: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_time_entries" does not exist' } },
    klaarin_workload_snapshots: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_workload_snapshots" does not exist' } },
    klaarin_calendar_holidays: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_calendar_holidays" does not exist' } },
    klaarin_workload_sync_runs: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_workload_sync_runs" does not exist' } },
    klaarin_scheduled_sync_runs: { data: null, error: { code: "42P01", message: 'relation "public.klaarin_scheduled_sync_runs" does not exist' } },
  };

  mocks.admin.mockReturnValue({
    from: vi.fn((table: string) => {
      const resolved = tablesPartial[table];
      const chain: Record<string, unknown> = {
        then: (resolve: (val: unknown) => void) => Promise.resolve(resolved).then(resolve),
        select: () => chain, eq: () => chain, is: () => chain, not: () => chain,
        lte: () => chain, gte: () => chain, or: () => chain, order: () => chain, limit: () => chain,
        maybeSingle: () => Promise.resolve(resolved),
      };
      return chain;
    }),
  });

  const partialRes = await GET(new NextRequest(`${url}?mode=monthly&from=2026-12-01&to=2026-12-31`));
  expect(partialRes.status).toBe(200);
  const partialBody = await partialRes.json();
  expect(partialBody.partialData).toBe(true);
  expect(partialBody.projects).toHaveLength(1);
  expect(partialBody.projects[0].projectName).toBe("Suzuki Web Maintenance");
  expect(partialBody.kpis.actualLoggedHours).toBeNull();
  expect(partialBody.diagnostics.map((d: { category: string }) => d.category)).toEqual(
    expect.arrayContaining(["migration_missing", "missing_oauth_scopes", "no_approved_mappings"]),
  );

  tablesPartial.projects = { data: null, error: { code: "42501", message: "permission denied for table projects" } };
  const errRes = await GET(new NextRequest(`${url}?mode=monthly&from=2026-12-01&to=2026-12-31`));
  expect(errRes.status).toBe(503);
  const errBody = await errRes.json();
  expect(errBody.code).toBe("workload_permission_denied");
});
