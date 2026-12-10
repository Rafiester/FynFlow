import { afterEach, describe, expect, it, vi } from "vitest";
import { readKlaarin } from "./mcp";
import { beginAuthorization, exchangeAuthorizationCode } from "./oauth";

const workspaceId = "fixture-workspace";
const actor = { displayName: "Fixture Admin" };
const jwt = "fixture.token";
const scope = "profile:read projects:read";
const redirectUri = "https://fynflow.example.test/api/workspace/klaarin/callback";
const inputSchema = { type: "object" };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture(options: {
  http?: number;
  wrongWorkspace?: boolean;
  extraScope?: boolean;
  denied?: boolean;
  retry?: boolean;
  malformed?: boolean;
} = {}) {
  const operations: string[] = [];
  const requestedCursors: (string | undefined)[] = [];
  let initializations = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: URL, init?: RequestInit) => {
    expect(String(url)).toBe("https://api.klaarin.com/mcp");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${jwt}`);
    expect(init?.redirect).toBe("error");
    if (init?.method === "GET") return new Response(null, { status: 405 });
    const message = JSON.parse(String(init?.body));
    operations.push(message.method);
    if (message.method === "notifications/initialized") return new Response(null, { status: 202 });
    const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: message.id, result });
    if (message.method === "initialize") {
      initializations++;
      if (options.http) return new Response(null, { status: options.http });
      if (options.retry && initializations === 1) return new Response(null, { status: 502 });
      return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "Klaarin fixture", version: "1" } });
    }
    if (message.method === "tools/list") return reply({
      tools: ["list_projects", "get_connection_context", "update_project", "list_tasks"].map((name) => ({ name, inputSchema })),
    });
    if (message.method !== "tools/call") throw Error("Unexpected MCP request");
    const { name, arguments: args } = message.params;
    operations.push(name);
    if (name === "get_connection_context") return reply({
      content: [], structuredContent: {
        actor,
        workspace: { id: options.wrongWorkspace ? "different" : workspaceId, name: "Fixture", role: "admin" },
        scopes: scope.split(" ").concat(options.extraScope ? ["projects:write"] : []),
      },
    });
    if (name !== "list_projects") throw Error("Unexpected tool call");
    requestedCursors.push(args.cursor);
    if (options.denied) return reply({
      content: [], isError: true, structuredContent: { error: { code: "INSUFFICIENT_SCOPE" } },
    });
    const page = args.cursor === "page-2" ? 2 : 1;
    expect(args.limit).toBeGreaterThan(0);
    return reply({ content: [], structuredContent: {
      workspaceId, items: [{ id: options.malformed ? "bad" : page, name: "Project", status: "active", startDate: null }],
      hasMore: page === 1, nextCursor: page === 1 ? "page-2" : null,
    } });
  }));
  return { operations, requestedCursors };
}

describe("Klaarin's read-only MCP boundary", () => {
  it("initializes, discovers, checks identity and reads every authorized project page", async () => {
    const { operations, requestedCursors } = fixture();
    const result = await readKlaarin(jwt, workspaceId, "projects");
    expect(result.details).toMatchObject({ workspaceId, workspaceName: "Fixture", accountName: actor.displayName });
    expect(result.details.tools).toEqual(["get_connection_context", "list_projects"]);
    expect(result.projects.map((project) => project.id)).toEqual([1, 2]);
    expect(requestedCursors).toEqual([undefined, "page-2"]);
    expect(operations).not.toContain("update_project");
    expect(operations).not.toContain("list_tasks");
  });

  it("tests project permission with just one page and retries a transient gateway failure once", async () => {
    const { operations, requestedCursors } = fixture({ retry: true });
    await expect(readKlaarin(jwt, workspaceId, "test")).resolves.toMatchObject({ projects: [] });
    expect(requestedCursors).toEqual([undefined]);
    expect(operations.filter((method) => method === "initialize")).toHaveLength(2);
  });

  it.each([
    [{ http: 401 }, "authentication"],
    [{ wrongWorkspace: true }, "workspace"],
    [{ extraScope: true }, "permissions"],
    [{ denied: true }, "permissions"],
    [{ malformed: true }, "response"],
  ] as const)("fails closed for %j", async (options, code) => {
    const { operations } = fixture(options);
    await expect(readKlaarin(jwt, workspaceId, "projects")).rejects.toMatchObject({ code });
    if ("wrongWorkspace" in options || "extraScope" in options) expect(operations).not.toContain("list_projects");
  });

  it("times out a stalled initialization", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const assertion = expect(readKlaarin(jwt, workspaceId, "test")).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(5_001);
    await assertion;
  });
});

it("uses the verified public-client OAuth flow with PKCE and read scopes only", async () => {
  const issuer = "https://api.klaarin.com";
  const resource = `${issuer}/mcp`;
  const consent = "https://klaarin.com/oauth/authorize";
  const registration = `${issuer}/api/oauth/register`;
  const token = `${issuer}/api/oauth/token`;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    expect(init?.redirect).toBe("error");
    if (url.endsWith("oauth-protected-resource")) return Response.json({ resource, authorization_servers: [issuer] });
    if (url.endsWith("oauth-authorization-server")) return Response.json({
      issuer, authorization_endpoint: consent, token_endpoint: token, registration_endpoint: registration,
      code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code"],
      token_endpoint_auth_methods_supported: ["none"],
    });
    if (url === registration) {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        redirect_uris: [redirectUri], grant_types: ["authorization_code"],
        scope, token_endpoint_auth_method: "none",
      });
      return Response.json({ client_id: "fixture-client" });
    }
    expect(url).toBe(token);
    expect(Object.fromEntries(init!.body as URLSearchParams)).toMatchObject({
      grant_type: "authorization_code", code: "fixture-code", resource, redirect_uri: redirectUri,
    });
    return Response.json({ access_token: jwt, token_type: "Bearer", expires_in: 3600 });
  }));
  const { url, pending } = await beginAuthorization(redirectUri, crypto.randomUUID(), null);
  const authorization = new URL(url);
  expect(authorization.searchParams.get("scope")).toBe(scope);
  expect(authorization.searchParams.get("state")).toBe(pending.state);
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url).not.toContain(pending.verifier);
  await expect(exchangeAuthorizationCode("fixture-code", pending, redirectUri)).resolves.toMatchObject({ token: jwt });
});
