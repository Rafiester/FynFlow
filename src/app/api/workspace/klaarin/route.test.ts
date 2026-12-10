import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
import { GET as callback } from "./callback/route";
import {
  authorizationCookie, currentKlaarinToken, getKlaarinConfiguration, openKlaarin,
  publicKlaarinConnection, sealKlaarin, withKlaarinAccess,
} from "@/services/klaarin/connection";
import * as oauth from "@/services/klaarin/oauth";
import * as mcp from "@/services/klaarin/mcp";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: mocks.admin,
}));
const url = "https://fynflow.example.test/api/workspace/klaarin";
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("requires an application Administrator for status, actions and OAuth callback", async () => {
  mocks.auth.mockResolvedValue({ ok: false, status: 403, error: "Insufficient permissions." });
  expect((await GET()).status).toBe(403);
  expect((await POST(new NextRequest(url, { method: "POST", body: '"connect"' }))).status).toBe(403);
  expect((await callback(new NextRequest(url + "/callback?code=unsolicited"))).status).toBe(403);
  expect(mocks.auth.mock.calls).toEqual(Array.from({ length: 3 }, () => [["administrator"]]));
  expect(mocks.admin).not.toHaveBeenCalled();
});

it("rejects cross-origin actions and callbacks without bound authorization state", async () => {
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "fixture-admin" } });
  const request = new NextRequest(url, { method: "POST", headers: { origin: "https://elsewhere.example.test" }, body: '"connect"' });
  expect((await POST(request)).status).toBe(403);
  const result = await callback(new NextRequest(url + "/callback?code=unsolicited"));
  expect(result.status).toBe(303);
  expect(result.headers.get("location")).toBe("https://fynflow.example.test/integration?klaarin=state");
  expect(mocks.admin).not.toHaveBeenCalled();
});

it("encrypts tokens, binds them to their intended context and rejects expiry before use", () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 12).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "fixture-workspace");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  const configuration = getKlaarinConfiguration();
  const grantId = crypto.randomUUID();
  const ciphertext = sealKlaarin("fixture-token", `grant:${grantId}`, configuration);
  expect(ciphertext).not.toContain("fixture-token");
  expect(() => openKlaarin(ciphertext, "oauth:someone", configuration)).toThrow("storage");
  expect(() => openKlaarin(ciphertext, `grant:${grantId}`, { ...configuration, workspaceId: "another" })).toThrow("storage");
  const saved = { grant_id: grantId, access_ciphertext: ciphertext, client_id: null, redirect_uri: null, last_success: null, checks: [] };
  expect(currentKlaarinToken({ ...saved, expires_at: new Date(Date.now() + 1_000).toISOString() }, configuration)).toBe("fixture-token");
  expect(() => currentKlaarinToken({ ...saved, expires_at: new Date(0).toISOString() }, configuration)).toThrow("expired");
});

it("saves only a verified grant after the account-bound OAuth callback", async () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 12).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "fixture-workspace");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "fixture-admin" } });
  const configuration = getKlaarinConfiguration();
  const pending = {
    state: "s".repeat(43), verifier: "v".repeat(43), clientId: "fixture-client",
    grantId: crypto.randomUUID(), expiresAt: Date.now() + 2_000,
  };
  const cookie = sealKlaarin(JSON.stringify(pending), "oauth:fixture-admin:https://fynflow.example.test", configuration);
  const headers = { cookie: `${authorizationCookie}=${cookie}` };
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const exchange = vi.spyOn(oauth, "exchangeAuthorizationCode")
    .mockResolvedValue({ token: "access.only.on.server", refreshToken: undefined, expiresAt });
  const read = vi.spyOn(mcp, "readKlaarin").mockResolvedValue({
    projects: [],
    details: {
      workspaceId: "fixture-workspace", workspaceName: "Fixture", accountName: "Administrator",
      workspaceRole: "admin", checkedAt: new Date().toISOString(),
      tools: ["get_connection_context", "list_projects"], responseTimeMs: 4,
    },
  });
  const builder = {
    update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { grant_id: "saved" } }),
  };
  const from = vi.fn(() => builder);
  mocks.admin.mockReturnValue({ from });
  const rejected = await callback(new NextRequest(url + "/callback?state=wrong&code=x", { headers }));
  expect(rejected.headers.get("location")).toContain("klaarin=state");
  expect(exchange).not.toHaveBeenCalled();
  const accepted = await callback(new NextRequest(url + `/callback?state=${pending.state}&code=x`, { headers }));
  expect(accepted.headers.get("location")).toContain("klaarin=connected");
  expect(accepted.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(read).toHaveBeenCalledWith("access.only.on.server", "fixture-workspace", "test");
  expect(from.mock.calls).toEqual([["klaarin_mcp_connection"]]);
  const write = builder.update.mock.calls[0]![0];
  expect(JSON.stringify(write)).not.toContain("access.only.on.server");
  expect(openKlaarin(write.access_ciphertext, `grant:${write.grant_id}`, configuration)).toBe("access.only.on.server");
  expect(builder.eq).toHaveBeenCalledWith("grant_id", pending.grantId);
});

it("keeps Connected status intact when Preview Projects fails with a response error", async () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 12).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "fixture-workspace");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "fixture-admin" } });
  const configuration = getKlaarinConfiguration();
  const grantId = crypto.randomUUID();
  const checkedAt = new Date().toISOString();
  const savedRow = {
    grant_id: grantId,
    client_id: "fixture-client",
    redirect_uri: "https://fynflow.example.test/api/workspace/klaarin/callback",
    access_ciphertext: sealKlaarin("valid.access.token", `grant:${grantId}`, configuration),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    last_success: {
      workspaceId: "fixture-workspace", workspaceName: "Floothink", accountName: "Rafi Ramadhan",
      workspaceRole: "admin", tools: ["get_connection_context" as const, "list_projects" as const],
      taskAccess: true, archivedTaskAccess: true, taskScopeGranted: true, refreshCapable: false,
      checkedAt, responseTimeMs: 120,
    },
    checks: [{ at: checkedAt, error: null }],
  };
  const update = vi.fn();
  mocks.admin.mockReturnValue({
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: savedRow }),
      update,
    })),
  });
  vi.spyOn(mcp, "readKlaarin").mockRejectedValue(new oauth.KlaarinFailure("response"));

  const response = await POST(new NextRequest(url, {
    method: "POST",
    headers: { origin: "https://fynflow.example.test", "content-type": "application/json" },
    body: JSON.stringify("projects"),
  }));
  const body = await response.json();
  expect(response.status).toBe(503);
  expect(body.code).toBe("response");
  expect(body.connection.error).toBeNull();
  expect(body.connection.details?.workspaceName).toBe("Floothink");
  expect(update).not.toHaveBeenCalled();
});

it("rotates expiring refresh tokens atomically once across concurrent callers", async () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 12).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "fixture-workspace");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  const configuration = getKlaarinConfiguration();
  const grantId = crypto.randomUUID();
  const checkedAt = new Date().toISOString();
  const secretPayload = JSON.stringify({
    v: 1, token: "expiring.token", refreshToken: "refresh.token.1", refreshCapable: true,
  });
  let currentRow = {
    grant_id: grantId,
    client_id: "fixture-client",
    redirect_uri: "https://fynflow.example.test/api/workspace/klaarin/callback",
    access_ciphertext: sealKlaarin(secretPayload, `grant:${grantId}`, configuration),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    last_success: {
      workspaceId: "fixture-workspace", workspaceName: "Floothink", accountName: "Rafi Ramadhan",
      workspaceRole: "admin", tools: ["get_connection_context" as const, "list_projects" as const],
      taskAccess: true, archivedTaskAccess: true, taskScopeGranted: true, refreshCapable: true,
      checkedAt, responseTimeMs: 120,
    },
    checks: [{ at: checkedAt, error: null }],
  };

  mocks.admin.mockReturnValue({
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn(async () => ({ data: currentRow })),
      update: vi.fn((patch) => ({
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn(async () => {
          currentRow = { ...currentRow, ...patch };
          return { data: { grant_id: patch.grant_id } };
        }),
      })),
    })),
  });

  const refreshSpy = vi.spyOn(oauth, "refreshAccessToken").mockResolvedValue({
    token: "fresh.token.2",
    refreshToken: "refresh.token.2",
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  });

  const [a, b] = await Promise.all([
    withKlaarinAccess(currentRow, configuration, async (token) => token),
    withKlaarinAccess(currentRow, configuration, async (token) => token),
  ]);
  expect(refreshSpy).toHaveBeenCalledTimes(1);
  expect(a.result).toBe("fresh.token.2");
  expect(b.result).toBe("fresh.token.2");
  expect(a.saved.grant_id).not.toBe(grantId);
  expect(JSON.parse(openKlaarin(currentRow.access_ciphertext, `grant:${currentRow.grant_id}`, configuration))).toMatchObject({
    token: "fresh.token.2",
    refreshToken: "refresh.token.2",
    refreshCapable: true,
  });

  const legacySummary = publicKlaarinConnection({
    ...currentRow,
    expires_at: new Date(0).toISOString(),
    last_success: { ...currentRow.last_success, refreshCapable: false },
  }, "fixture-workspace");
  expect(legacySummary.error).toBe("expired");
  expect(legacySummary.refreshSupported).toBe(false);
});
