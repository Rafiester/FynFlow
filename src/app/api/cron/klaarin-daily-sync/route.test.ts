import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";
import * as connection from "@/services/klaarin/connection";
import * as projectDirectory from "@/services/klaarin/project-directory";
import * as teamWorkload from "@/services/klaarin/team-workload";
import * as taskDirectory from "@/services/klaarin/task-directory";
import { SYSTEM_CRON_ACTOR_ID } from "@/services/klaarin/scheduled-sync";
import { KlaarinFailure } from "@/services/klaarin/oauth";

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: vi.fn(),
  createSupabaseAdminClient: mocks.admin,
}));

const url = "https://fynflow.example.test/api/cron/klaarin-daily-sync";
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("fails closed when KLAARIN_CRON_SECRET is missing or bearer authorization mismatches", async () => {
  const unconfigured = await POST(new NextRequest(url, { method: "POST" }));
  expect(unconfigured.status).toBe(503);

  vi.stubEnv("KLAARIN_CRON_SECRET", "super-secret-cron-token-1234");
  const missingHeader = await POST(new NextRequest(url, { method: "POST" }));
  expect(missingHeader.status).toBe(401);

  const wrongSecret = await POST(new NextRequest(url, {
    method: "POST",
    headers: { authorization: "Bearer wrong-secret-cron-token-0000" },
  }));
  expect(wrongSecret.status).toBe(401);
});

it("skips scheduled cron cleanly when dailyAutoSyncEnabled is disabled", async () => {
  vi.stubEnv("KLAARIN_CRON_SECRET", "super-secret-cron-token-1234");
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 5).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");

  const insertedPayloads: unknown[] = [];
  mocks.admin.mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === "workspace_settings") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { settings: { sync: { dailyAutoSyncEnabled: false } } }, error: null }),
        };
      }
      if (table === "klaarin_scheduled_sync_runs") {
        return {
          insert: vi.fn((row) => {
            insertedPayloads.push(row);
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: { id: "run-1", ...row }, error: null }),
            };
          }),
        };
      }
      throw Error(`Unexpected table ${table}`);
    }),
  });

  const res = await POST(new NextRequest(url, {
    method: "POST",
    headers: { authorization: "Bearer super-secret-cron-token-1234", "content-type": "application/json" },
    body: JSON.stringify({ trigger: "cron" }),
  }));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.status).toBe("skipped");
  expect(insertedPayloads[0]).toMatchObject({ status: "skipped", trigger: "cron" });
});

it("executes automated cron pipeline end-to-end without browser sessions and retries transient failures once", async () => {
  vi.stubEnv("KLAARIN_CRON_SECRET", "super-secret-cron-token-1234");
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 5).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");

  const grantId = crypto.randomUUID();
  const savedConn = {
    grant_id: grantId,
    client_id: "c1",
    redirect_uri: "https://fynflow.example.test/api/workspace/klaarin/callback",
    access_ciphertext: "cipher",
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    last_success: {
      workspaceId: "cmp0x0j9s0002x8r21uuynchk", workspaceName: "Floothink", accountName: "Rafi",
      workspaceRole: "admin", tools: ["get_connection_context", "list_projects"] as ("get_connection_context" | "list_projects")[],
      taskAccess: true, teamAccess: true, timeAccess: true, workloadAccess: true, holidayAccess: true,
      refreshCapable: true, checkedAt: new Date().toISOString(), responseTimeMs: 50,
    },
    checks: [{ at: new Date().toISOString(), error: null }],
  };
  vi.spyOn(connection, "savedKlaarinConnection").mockResolvedValue(savedConn);
  vi.spyOn(connection, "resolveKlaarinAccess").mockResolvedValue({ token: "t1", saved: savedConn, refreshed: false });

  vi.spyOn(projectDirectory, "syncKlaarinProjectDirectory").mockResolvedValue({
    id: "r-proj",
    started_at: new Date().toISOString(),
    finished_at: new Date().toISOString(),
    status: "succeeded",
    retrieved: 12,
    inserted: 1,
    updated: 0,
    marked_unavailable: 0,
    error: null,
  });

  const teamSpy = vi.spyOn(teamWorkload, "syncKlaarinTeamDirectory")
    .mockRejectedValueOnce(new KlaarinFailure("timeout"))
    .mockResolvedValueOnce({
      id: "r-team", sync_kind: "teams", team_ids: [], period_from: null, period_to: null,
      started_at: new Date().toISOString(), finished_at: new Date().toISOString(), lease_until: new Date().toISOString(),
      status: "succeeded", stage: "finished", pages: 2, retrieved: 5, processed: 5, details: null, error: null,
    });
  vi.spyOn(teamWorkload, "syncKlaarinCalendar").mockResolvedValue({
    id: "r-cal", sync_kind: "calendar", team_ids: [], period_from: "2026-12-01", period_to: "2026-12-31",
    started_at: new Date().toISOString(), finished_at: new Date().toISOString(), lease_until: new Date().toISOString(),
    status: "succeeded", stage: "finished", pages: 1, retrieved: 1, processed: 1, details: null, error: null,
  });
  vi.spyOn(teamWorkload, "syncKlaarinWorkload").mockResolvedValue({
    id: "r-wl", sync_kind: "workload", team_ids: [10], period_from: "2026-12-01", period_to: "2026-12-31",
    started_at: new Date().toISOString(), finished_at: new Date().toISOString(), lease_until: new Date().toISOString(),
    status: "succeeded", stage: "finished", pages: 1, retrieved: 4, processed: 4, details: null, error: null,
  });
  vi.spyOn(teamWorkload, "syncKlaarinTimeLogs").mockResolvedValue({
    id: "r-time", sync_kind: "time_logs", team_ids: [10], period_from: "2026-12-01", period_to: "2026-12-10",
    started_at: new Date().toISOString(), finished_at: new Date().toISOString(), lease_until: new Date().toISOString(),
    status: "succeeded", stage: "finished", pages: 2, retrieved: 12, processed: 12, details: null, error: null,
  });
  const taskSpy = vi.spyOn(taskDirectory, "syncTaskProject").mockResolvedValue(undefined);

  let finalRow: Record<string, unknown> = {};
  mocks.admin.mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === "workspace_settings") {
        return {
          select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { settings: { sync: { dailyAutoSyncEnabled: true } } }, error: null }),
        };
      }
      if (table === "klaarin_task_project_links") {
        return {
          select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
          then: (resolve: (val: unknown) => void) => Promise.resolve({ data: [{ project_id: "proj-1" }], error: null }).then(resolve),
        };
      }
      if (table === "klaarin_scheduled_sync_runs") {
        return {
          update: vi.fn((patch) => {
            finalRow = { ...finalRow, ...patch };
            return {
              eq: vi.fn().mockReturnThis(),
              lte: vi.fn().mockResolvedValue({ error: null }),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: { id: "sched-1", trigger: "cron", attempt: 1, ...finalRow }, error: null }),
            };
          }),
          insert: vi.fn((row) => ({
            select: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({ data: { id: "sched-1", ...row }, error: null }),
          })),
        };
      }
      throw Error(`Unexpected table ${table}`);
    }),
  });

  const res = await POST(new NextRequest(url, {
    method: "POST",
    headers: { authorization: "Bearer super-secret-cron-token-1234", "content-type": "application/json" },
    body: JSON.stringify({ trigger: "cron" }),
  }));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.status).toBe("succeeded");
  expect(teamSpy).toHaveBeenCalledTimes(2); // 1 transient retry!
  expect(taskSpy).toHaveBeenCalledWith("proj-1", {}, SYSTEM_CRON_ACTOR_ID, expect.any(Function));
  expect((finalRow.steps as Record<string, { retries: number }>).teams?.retries).toBe(1);
});
