import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
import { GET as callback } from "./callback/route";
import {
  authorizationCookie, currentKlaarinToken, getKlaarinConfiguration, openKlaarin, sealKlaarin,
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
    .mockResolvedValue({ token: "access.only.on.server", expiresAt });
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
