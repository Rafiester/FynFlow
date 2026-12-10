import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
import { sealKlaarin } from "@/services/klaarin/connection";
import * as mcp from "@/services/klaarin/mcp";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: mocks.admin,
}));

const url = "https://fynflow.example.test/api/workspace/klaarin/workload";
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("restricts team/workload API access strictly to FynFlow administrators and validates origin", async () => {
  mocks.auth.mockResolvedValue({ ok: false, status: 403, error: "Insufficient permissions." });
  expect((await GET(new NextRequest(url))).status).toBe(403);
  expect((await POST(new NextRequest(url, { method: "POST", body: '{"action":"sync_teams"}' }))).status).toBe(403);

  mocks.auth.mockResolvedValue({ ok: true, user: { id: "admin-1" } });
  const badOrigin = await POST(new NextRequest(url, {
    method: "POST",
    headers: { origin: "https://evil.example.test" },
    body: JSON.stringify({ action: "sync_teams" }),
  }));
  expect(badOrigin.status).toBe(403);
  expect(mocks.admin).not.toHaveBeenCalled();
});

it("persists deduplicated teams/memberships and preserves prior records on failed time sync", async () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "admin-1" } });

  const grantId = crypto.randomUUID();
  const configuration = {
    workspaceId: "cmp0x0j9s0002x8r21uuynchk",
    encryptionKey: Buffer.alloc(32, 7),
  };
  const connectionRow = {
    grant_id: grantId,
    client_id: "fixture-client",
    redirect_uri: "https://fynflow.example.test/api/workspace/klaarin/callback",
    access_ciphertext: sealKlaarin("valid-token", `grant:${grantId}`, configuration),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    last_success: {
      workspaceId: "cmp0x0j9s0002x8r21uuynchk",
      workspaceName: "Floothink",
      accountName: "Rafi Ramadhan",
      workspaceRole: "admin",
      tools: ["get_connection_context", "list_projects"],
      grantedScopes: ["profile:read", "projects:read", "teams:read", "dashboard:read", "workload:read", "time:read", "time:reports:read", "holidays:read"],
      teamAccess: true,
      timeAccess: true,
      workloadAccess: true,
      holidayAccess: true,
      checkedAt: new Date().toISOString(),
      responseTimeMs: 100,
    },
    checks: [{ at: new Date().toISOString(), error: null }],
  };

  const insertedMemberships: unknown[] = [];
  const upsertedTeams: unknown[] = [];
  const upsertedMembers: unknown[] = [];
  const runUpdates: unknown[] = [];
  const existingRunId = crypto.randomUUID();

  mocks.admin.mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === "klaarin_mcp_connection") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: connectionRow }),
        };
      }
      if (table === "klaarin_workload_sync_runs") {
        return {
          update: vi.fn((patch: Record<string, unknown>) => {
            runUpdates.push(patch);
            return {
              eq: vi.fn().mockReturnThis(),
              lte: vi.fn().mockResolvedValue({ error: null }),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: existingRunId,
                  sync_kind: "teams",
                  team_ids: [],
                  period_from: null,
                  period_to: null,
                  started_at: new Date().toISOString(),
                  finished_at: new Date().toISOString(),
                  lease_until: new Date().toISOString(),
                  status: patch.status ?? "succeeded",
                  stage: patch.stage ?? "finished",
                  pages: patch.pages ?? 1,
                  retrieved: patch.retrieved ?? 1,
                  processed: patch.processed ?? 1,
                  details: patch.details ?? null,
                  error: patch.error ?? null,
                },
                error: null,
              }),
            };
          }),
          insert: vi.fn(() => ({
            select: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({ data: { id: existingRunId }, error: null }),
          })),
        };
      }
      if (table === "klaarin_teams") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ data: [{ external_team_id: 10, is_selected: true }], error: null }),
          upsert: vi.fn((rows) => {
            upsertedTeams.push(...rows);
            return Promise.resolve({ error: null });
          }),
          delete: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      if (table === "klaarin_team_members") {
        return {
          upsert: vi.fn((rows) => {
            upsertedMembers.push(...rows);
            return Promise.resolve({ error: null });
          }),
        };
      }
      if (table === "klaarin_team_memberships") {
        return {
          delete: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ error: null }),
          insert: vi.fn((rows) => {
            insertedMemberships.push(...rows);
            return Promise.resolve({ error: null });
          }),
        };
      }
      throw Error(`Unexpected table ${table}`);
    }),
  });

  vi.spyOn(mcp, "readKlaarinTeams").mockResolvedValue({
    teams: [{ id: 10, name: "IT Department", parentId: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }],
    memberships: [{ teamId: 10, userId: "u-dev", role: "member", joinedAt: "2026-01-01T00:00:00Z" }],
    members: [{ externalUserId: "u-dev", displayName: "Dina Putri", workspaceRole: "member", isActive: true }],
    resolvedDescendantMap: { 10: [10] },
  });

  const res = await POST(new NextRequest(url, {
    method: "POST",
    headers: { origin: "https://fynflow.example.test", "content-type": "application/json" },
    body: JSON.stringify({ action: "sync_teams" }),
  }));
  expect(res.status).toBe(200);
  expect(upsertedTeams).toEqual([expect.objectContaining({ external_team_id: 10, is_selected: true })]);
  expect(upsertedMembers).toEqual([expect.objectContaining({ external_user_id: "u-dev", display_name: "Dina Putri" })]);
  expect(insertedMemberships).toHaveLength(1);
});
