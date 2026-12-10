import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readKlaarin, readKlaarinPersistedHolidays, readKlaarinTasks, readKlaarinTeams,
  readKlaarinTimeReportEntries, readKlaarinWorkloadSnapshot,
} from "./mcp";
import { klaarinGrantedScopes } from "@/features/klaarin/connection-model";
import { beginAuthorization, exchangeAuthorizationCode, refreshAccessToken } from "./oauth";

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
  archived?: boolean;
  tasks?: "allowed" | "private" | "member" | "forced-mine" | "wrong-project" | "wrong-item" | "missing-cursor" | "loop" | "unknown-privacy" | "wrong-deadline" | "empty" | "late-denial";
} = {}) {
  const operations: string[] = [];
  const requestedCursors: (string | undefined)[] = [];
  const taskRequests: Record<string, unknown>[] = [];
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
      tools: [
        "list_projects", "get_connection_context", "update_project", "list_tasks",
        ...(options.archived ? ["list_archived_tasks"] : []),
      ].map((name) => ({ name, inputSchema })),
    });
    if (message.method !== "tools/call") throw Error("Unexpected MCP request");
    const { name, arguments: args } = message.params;
    operations.push(name);
    if (name === "get_connection_context") return reply({
      content: [], structuredContent: {
        actor,
        workspace: { id: options.wrongWorkspace ? "different" : workspaceId, name: "Fixture", role: options.tasks === "member" ? "member" : "admin" },
        scopes: scope.split(" ").concat(options.extraScope ? ["projects:write"] : [], options.tasks ? ["tasks:read"] : []),
      },
    });
    if ((name === "list_tasks" || name === "list_archived_tasks") && options.tasks) {
      taskRequests.push(args);
      const second = args.cursor === "task-page-2";
      if (second && options.tasks === "late-denial") return reply({
        content: [], isError: true, structuredContent: { error: { code: "RATE_LIMITED" } },
      });
      const more = options.tasks !== "empty" && (!second || options.tasks === "loop");
      return reply({ content: [], structuredContent: {
        workspaceId, ...(name === "list_tasks" ? { timezone: "Asia/Jakarta", filters: {
          mine: options.tasks === "forced-mine", projectId: options.tasks === "wrong-project" ? 2 : 9,
          deadlineFrom: options.tasks === "wrong-deadline" ? null : args.deadlineFrom ?? null,
          deadlineTo: args.deadlineTo ?? null, query: null, status: null,
        } } : {}),
        items: options.tasks === "empty" ? [] : [{
          id: (second ? 40 : 39) + (name === "list_archived_tasks" ? 10 : 0),
          projectId: options.tasks === "wrong-item" ? 2 : 9, name: "Verbatim task",
          isPrivate: options.tasks === "unknown-privacy" ? undefined : options.tasks === "private" && second,
          status: "in_progress", priority: "normal", assignee: { id: "source-assignee", displayName: "Fixture Assignee" },
          startDate: "2026-12-01", deadline: null, customEstimatedDays: null, customEstimatedHours: "0",
          customEstimatedMinutes: "12.5", categoryId: null, timelineId: 34, typeId: 17,
          url: second ? "https://untrusted.example.test/task/40" : "https://klaarin.com/tasks/39",
          createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-02T00:00:00.123Z",
          tags: ["fixture"], description: "Discard unrequested content",
        }],
        hasMore: more, nextCursor: more && options.tasks !== "missing-cursor" ? "task-page-2" : null,
      } });
    }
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
  return { operations, requestedCursors, taskRequests };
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

describe("Klaarin project-wide task retrieval", () => {
  it("requests all pages for the approved project with identical deadline bounds and normalizes only allowed metadata", async () => {
    const { operations, taskRequests } = fixture({ tasks: "allowed" });
    const progress = vi.fn(async () => {});
    const deadlineFrom = "2026-12-01";
    const tasks = await readKlaarinTasks(jwt, workspaceId, 9, { deadlineFrom }, progress);
    expect(taskRequests).toEqual([
      { projectId: 9, mine: false, limit: 100, deadlineFrom },
      { projectId: 9, mine: false, limit: 100, deadlineFrom, cursor: "task-page-2" },
    ]);
    expect(progress.mock.calls).toEqual([[1, 1], [2, 2]]);
    expect(tasks[0]).toMatchObject({
      id: 39, projectId: 9, name: "Verbatim task", customEstimatedDays: null,
      customEstimatedHours: "0", customEstimatedMinutes: "12.5",
      assignee: { id: "source-assignee", displayName: "Fixture Assignee" },
      url: "https://klaarin.com/tasks/39",
    });
    expect(tasks[1]).toMatchObject({ id: 40, url: null });
    expect(tasks[0]).not.toHaveProperty("description");
    expect(tasks[0]).not.toHaveProperty("tags");
    expect(operations).not.toContain("update_project");
  });

  it("drops private content and distinguishes an empty page from failure", async () => {
    fixture({ tasks: "private" });
    const progress = vi.fn(async () => {});
    const tasks = await readKlaarinTasks(jwt, workspaceId, 9, {}, progress);
    expect(tasks[1]).toEqual({ id: 40, projectId: 9, updatedAt: "2026-12-02T00:00:00.123Z", isPrivate: true, archived: false });
    fixture({ tasks: "empty" });
    await expect(readKlaarinTasks(jwt, workspaceId, 9, {}, progress)).resolves.toEqual([]);
    expect(progress).toHaveBeenLastCalledWith(1, 0);
  });

  it("marks archive state only from the dedicated tool when the grant advertises it", async () => {
    const { operations, taskRequests } = fixture({ tasks: "allowed", archived: true });
    const onPage = vi.fn(async () => {});
    const result = await readKlaarinTasks(jwt, workspaceId, 9, {}, onPage);
    expect(operations.filter((name) => name === "list_archived_tasks")).toHaveLength(2);
    expect(taskRequests.map(({ mine, projectId }) => ({ mine, projectId }))).toEqual(
      Array.from({ length: 4 }, () => ({ mine: false, projectId: 9 })),
    );
    expect(result.map(({ id, archived }) => [id, archived])).toEqual([[39, false], [40, false], [49, true], [50, true]]);
    expect(onPage).toHaveBeenLastCalledWith(4, 4);
  });

  it.each([
    ["member", "task_access"], ["forced-mine", "task_scope"], ["wrong-project", "task_scope"],
    ["wrong-item", "task_scope"], ["missing-cursor", "response"], ["loop", "response"],
    ["unknown-privacy", "response"], ["wrong-deadline", "task_scope"], ["late-denial", "quota"],
  ] as const)("rejects %s without returning a partial task set", async (tasks, code) => {
    const { taskRequests } = fixture({ tasks });
    await expect(readKlaarinTasks(jwt, workspaceId, 9, { deadlineFrom: "2026-12-01" }, async () => {}))
      .rejects.toMatchObject({ code });
    if (tasks === "member") expect(taskRequests).toHaveLength(0);
  });

  it("keeps legacy project-only grants usable without issuing task requests", async () => {
    const { taskRequests } = fixture();
    await expect(readKlaarin(jwt, workspaceId, "test")).resolves.toMatchObject({ details: { taskAccess: false } });
    await expect(readKlaarinTasks(jwt, workspaceId, 9, {}, async () => {})).rejects.toMatchObject({ code: "task_access" });
    expect(taskRequests).toHaveLength(0);
  });
});

it("uses the verified public-client OAuth flow with PKCE and read scopes only", async () => {
  const expectedScope = klaarinGrantedScopes.join(" ");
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
        scope: expectedScope, token_endpoint_auth_method: "none",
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
  expect(authorization.searchParams.get("scope")).toBe(expectedScope);
  expect(authorization.searchParams.get("state")).toBe(pending.state);
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url).not.toContain(pending.verifier);
  await expect(exchangeAuthorizationCode("fixture-code", pending, redirectUri)).resolves.toMatchObject({ token: jwt });
});

describe("Verified Klaarin live project discovery and OAuth refresh regression fixtures", () => {
  it("decodes live list_projects metadata, nullable dates, content-text JSON fallback, deduplicates IDs, and validates opaque cursors", async () => {
    const liveWorkspaceId = "cmp0x0j9s0002x8r21uuynchk";
    const requestedCursors: (string | undefined)[] = [];
    let pageCalls = 0;

    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "GET") return new Response(null, { status: 405 });
      const message = JSON.parse(String(init?.body));
      if (message.method === "notifications/initialized") return new Response(null, { status: 202 });
      const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: message.id, result });
      if (message.method === "initialize") {
        return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "Klaarin", version: "1" } });
      }
      if (message.method === "tools/list") {
        return reply({
          tools: ["get_connection_context", "list_projects", "list_tasks", "list_archived_tasks"].map((name) => ({ name, inputSchema })),
        });
      }
      const { name, arguments: args } = message.params;
      if (name === "get_connection_context") {
        return reply({
          content: [{
            type: "text",
            text: JSON.stringify({
              actor: { displayName: "Rafi Ramadhan" },
              workspace: { id: liveWorkspaceId, name: "Floothink", role: "admin" },
              scopes: ["profile:read", "projects:read", "tasks:read"],
            }),
          }],
        });
      }
      if (name === "list_projects") {
        requestedCursors.push(args.cursor);
        pageCalls++;
        expect(args.limit).toBe(50);
        if (pageCalls === 1) {
          return reply({
            content: [],
            structuredContent: {
              workspaceId: liveWorkspaceId,
              items: [
                {
                  id: 8,
                  name: "[Sample] FDR Tire - SMM",
                  status: "in-progress",
                  startDate: "2026-08-01",
                  deadline: "2026-08-30",
                  url: "https://klaarin.com/dashboard/tasks?project=8",
                  createdAt: "2026-05-19T03:15:12.096Z",
                  updatedAt: "2026-07-28T15:34:13.367Z",
                },
                {
                  id: 9,
                  name: "Internal Platform",
                  status: "",
                  startDate: null,
                  deadline: null,
                  url: null,
                },
              ],
              hasMore: true,
              nextCursor: "opaque-cursor-page-2",
              filters: { query: null },
            },
          });
        }
        return reply({
          content: [{
            type: "text",
            text: JSON.stringify({
              workspaceId: liveWorkspaceId,
              items: [
                { id: 9, name: "Internal Platform", status: null, startDate: null, deadline: null },
                { id: 10, name: "Brand Refresh", status: "planned", startDate: "2026-09-01 00:00:00", deadline: "" },
              ],
              hasMore: false,
              nextCursor: "",
              filters: { query: null },
            }),
          }],
        });
      }
      throw Error(`Unexpected tool ${name}`);
    }));

    const result = await readKlaarin(jwt, liveWorkspaceId, "projects");
    expect(requestedCursors).toEqual([undefined, "opaque-cursor-page-2"]);
    expect(result.projects).toEqual([
      expect.objectContaining({ id: 8, name: "[Sample] FDR Tire - SMM", status: "in-progress", startDate: "2026-08-01", deadline: "2026-08-30" }),
      expect.objectContaining({ id: 9, name: "Internal Platform", status: null, startDate: null, deadline: null }),
      expect.objectContaining({ id: 10, name: "Brand Refresh", status: "planned", startDate: "2026-09-01 00:00:00", deadline: null }),
    ]);
  });

  it("rejects repeated pagination cursors without leaking payload data in logs", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "GET") return new Response(null, { status: 405 });
      const message = JSON.parse(String(init?.body));
      if (message.method === "notifications/initialized") return new Response(null, { status: 202 });
      const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: message.id, result });
      if (message.method === "initialize") {
        return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "Klaarin", version: "1" } });
      }
      if (message.method === "tools/list") {
        return reply({ tools: ["get_connection_context", "list_projects"].map((name) => ({ name, inputSchema })) });
      }
      const { name } = message.params;
      if (name === "get_connection_context") {
        return reply({ structuredContent: { actor, workspace: { id: workspaceId, name: "Fixture", role: "admin" }, scopes: ["profile:read", "projects:read"] } });
      }
      return reply({
        structuredContent: {
          workspaceId,
          items: [{ id: 1, name: "Secret Client Project", status: "active", startDate: null, deadline: null }],
          hasMore: true,
          nextCursor: "stuck-cursor",
        },
      });
    }));

    await expect(readKlaarin(jwt, workspaceId, "projects")).rejects.toMatchObject({ code: "response" });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("Secret Client Project");
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(jwt);
  });

  it("opts into OAuth refresh_token rotation when supported and flags invalid_grant as expired", async () => {
    const issuer = "https://api.klaarin.com";
    const resource = `${issuer}/mcp`;
    const consent = "https://klaarin.com/oauth/authorize";
    const registration = `${issuer}/api/oauth/register`;
    const token = `${issuer}/api/oauth/token`;
    let refreshCalls = 0;

    vi.stubGlobal("fetch", vi.fn(async (target: string, init?: RequestInit) => {
      if (target.endsWith("oauth-protected-resource")) return Response.json({ resource, authorization_servers: [issuer] });
      if (target.endsWith("oauth-authorization-server")) {
        return Response.json({
          issuer, authorization_endpoint: consent, token_endpoint: token, registration_endpoint: registration,
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      }
      if (target === registration) {
        expect(JSON.parse(String(init?.body)).grant_types).toEqual(["authorization_code", "refresh_token"]);
        return Response.json({ client_id: "refresh-capable-client" });
      }
      expect(target).toBe(token);
      const body = Object.fromEntries(init!.body as URLSearchParams);
      if (body.grant_type === "authorization_code") {
        return Response.json({ access_token: "token.one", refresh_token: "rt.one", token_type: "Bearer", expires_in: 3600 });
      }
      expect(body.grant_type).toBe("refresh_token");
      refreshCalls++;
      if (refreshCalls === 1) {
        expect(body.refresh_token).toBe("rt.one");
        return Response.json({ access_token: "token.two", refresh_token: "rt.two", token_type: "Bearer", expires_in: 3600 });
      }
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }));

    const { pending } = await beginAuthorization(redirectUri, crypto.randomUUID(), null);
    expect(pending.clientId).toBe("refresh-capable-client");
    const initial = await exchangeAuthorizationCode("code-1", pending, redirectUri);
    expect(initial).toMatchObject({ token: "token.one", refreshToken: "rt.one" });
    const rotated = await refreshAccessToken("rt.one", pending.clientId);
    expect(rotated).toMatchObject({ token: "token.two", refreshToken: "rt.two" });
    await expect(refreshAccessToken("rt.one", pending.clientId)).rejects.toMatchObject({ code: "expired" });
  });
});

describe("Phase 4A Klaarin teams, time reports, native workload, and holidays", () => {
  it("retrieves teams, nested subteams, active member display names, and workspace roles without emails", async () => {
    const operations: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "GET") return new Response(null, { status: 405 });
      const message = JSON.parse(String(init?.body));
      if (message.method === "notifications/initialized") return new Response(null, { status: 202 });
      const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: message.id, result });
      if (message.method === "initialize") {
        return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "Klaarin", version: "1" } });
      }
      if (message.method === "tools/list") {
        return reply({
          tools: [
            "get_connection_context", "list_projects", "list_teams", "get_team",
            "get_dashboard_team_members", "get_dashboard_workload",
          ].map((name) => ({ name, inputSchema })),
        });
      }
      const { name, arguments: args } = message.params;
      operations.push(name);
      if (name === "get_connection_context") {
        return reply({
          structuredContent: {
            actor,
            workspace: { id: workspaceId, name: "Floothink", role: "admin" },
            scopes: ["profile:read", "projects:read", "teams:read", "dashboard:read", "workload:read"],
          },
        });
      }
      if (name === "list_teams") {
        return reply({
          structuredContent: {
            workspaceId,
            data: {
              items: [
                { id: 10, name: "IT Department", parentId: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
                { id: 11, name: "Backend Team", parentId: 10, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
                { id: 20, name: "Marketing", parentId: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
              ],
            },
          },
        });
      }
      if (name === "get_team") {
        const byTeam: Record<number, { id: number; name: string; parentId: number | null; members: { userId: string; role: string; joinedAt: string }[] }> = {
          10: { id: 10, name: "IT Department", parentId: null, members: [{ userId: "u-lead", role: "lead", joinedAt: "2026-01-01T00:00:00Z" }] },
          11: { id: 11, name: "Backend Team", parentId: 10, members: [{ userId: "u-lead", role: "member", joinedAt: "2026-01-01T00:00:00Z" }, { userId: "u-dev", role: "member", joinedAt: "2026-02-01T00:00:00Z" }] },
          20: { id: 20, name: "Marketing", parentId: null, members: [{ userId: "u-mkt", role: "member", joinedAt: "2026-01-01T00:00:00Z" }] },
        };
        return reply({ structuredContent: { workspaceId, data: { ...byTeam[args.teamId], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } } });
      }
      if (name === "get_dashboard_team_members") {
        return reply({
          structuredContent: {
            workspaceId,
            data: { users: [{ id: "u-lead", name: "Rafi Ramadhan" }, { id: "u-dev", name: "Dina Putri" }, { id: "u-mkt", name: "Budi" }] },
          },
        });
      }
      if (name === "get_dashboard_workload") {
        return reply({
          structuredContent: {
            workspaceId,
            data: {
              workloads: [
                {
                  userId: "u-dev", userName: "Dina Putri", role: "member", taskCount: 0,
                  todoHours: 0, inProgressHours: 0, internalReviewHours: 0, clientReviewHours: 0,
                  completedHours: 0, activeHours: 0, remainingHours: 0, totalCapacity: 140,
                  utilizationPercentage: 0, unavailableReason: null,
                  todoCount: 0, inProgressCount: 0, internalReviewCount: 0, clientReviewCount: 0, completedCount: 0,
                },
              ],
              settings: { workingHoursPerDay: 7, workingDaysPerMonth: 20, totalMonthlyHours: 140, mode: "monthly" },
              timeDataAvailable: true,
            },
          },
        });
      }
      throw Error(`Unexpected tool ${name}`);
    }));

    const result = await readKlaarinTeams(jwt, workspaceId);
    expect(operations).not.toContain("list_workspace_member_directory");
    expect(result.resolvedDescendantMap[10]).toEqual([10, 11]);
    expect(result.members.map((m) => m.externalUserId).sort()).toEqual(["u-dev", "u-lead", "u-mkt"]);
    const dev = result.members.find((m) => m.externalUserId === "u-dev");
    expect(dev).toMatchObject({ displayName: "Dina Putri", workspaceRole: "member", isActive: true });
    expect(dev).not.toHaveProperty("email");
  });

  it("chunks time report dates in Asia/Jakarta, preserves null duration & running timers, and splits truncated chunks", async () => {
    const startCalls: { startDate: string; endDate: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "GET") return new Response(null, { status: 405 });
      const message = JSON.parse(String(init?.body));
      if (message.method === "notifications/initialized") return new Response(null, { status: 202 });
      const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: message.id, result });
      if (message.method === "initialize") {
        return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "Klaarin", version: "1" } });
      }
      if (message.method === "tools/list") {
        return reply({
          tools: ["get_connection_context", "list_projects", "list_time_report_entries"].map((name) => ({ name, inputSchema })),
        });
      }
      const { name, arguments: args } = message.params;
      if (name === "get_connection_context") {
        return reply({
          structuredContent: {
            actor,
            workspace: { id: workspaceId, name: "Floothink", role: "admin" },
            scopes: ["profile:read", "projects:read", "time:read", "time:reports:read"],
          },
        });
      }
      if (name === "list_time_report_entries") {
        startCalls.push({ startDate: args.startDate, endDate: args.endDate });
        const spanMs = Date.parse(args.endDate) - Date.parse(args.startDate);
        if (spanMs > 86_400_000) {
          // Simulate hitting API cap on multi-day chunk -> must split into single-day batches automatically!
          return reply({ structuredContent: { workspaceId, data: { items: [], truncated: true } } });
        }
        if (args.startDate === "2026-11-30T17:00:00.000Z") {
          return reply({
            structuredContent: {
              workspaceId,
              data: {
                items: [
                  {
                    id: 101, userId: "u-dev", taskId: 50, projectId: 8,
                    startTime: "2026-12-01T15:00:00.000Z", endTime: "2026-12-01T19:00:00.000Z",
                    durationSeconds: 14400, description: "Private text drop me", adminComment: "Secret",
                  },
                  {
                    id: 102, userId: "u-dev", taskId: 51, projectId: 8,
                    startTime: "2026-12-01T02:00:00.000Z", endTime: null, duration: null,
                  },
                ],
              },
            },
          });
        }
        return reply({ structuredContent: { workspaceId, data: { items: [] } } });
      }
      throw Error(`Unexpected tool ${name}`);
    }));

    const { entries } = await readKlaarinTimeReportEntries(jwt, workspaceId, {
      periodFrom: "2026-12-01",
      periodTo: "2026-12-02",
      userIds: ["u-dev"],
    });
    // First call covers Dec 1 00:00 WIB -> Dec 2 23:59:59.999 WIB in UTC; truncated -> splits cleanly!
    expect(startCalls[0]).toEqual({
      startDate: "2026-11-30T17:00:00.000Z",
      endDate: "2026-12-02T16:59:59.999Z",
    });
    expect(entries).toEqual([
      {
        id: 101, userId: "u-dev", taskId: 50, projectId: 8,
        startAt: "2026-12-01T15:00:00.000Z", endAt: "2026-12-01T19:00:00.000Z",
        durationSeconds: 14400, isRunning: false, taskIsArchived: false,
      },
      {
        id: 102, userId: "u-dev", taskId: 51, projectId: 8,
        startAt: "2026-12-01T02:00:00.000Z", endAt: null,
        durationSeconds: null, isRunning: true, taskIsArchived: false,
      },
    ]);
  });

  it("parses native get_dashboard_workload and read-only persisted holidays without mutating", async () => {
    const operations: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "GET") return new Response(null, { status: 405 });
      const message = JSON.parse(String(init?.body));
      if (message.method === "notifications/initialized") return new Response(null, { status: 202 });
      const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: message.id, result });
      if (message.method === "initialize") {
        return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "Klaarin", version: "1" } });
      }
      if (message.method === "tools/list") {
        return reply({
          tools: [
            "get_connection_context", "list_projects", "get_dashboard_workload",
            "list_persisted_public_holidays", "initialize_public_holidays",
          ].map((name) => ({ name, inputSchema })),
        });
      }
      const { name } = message.params;
      operations.push(name);
      if (name === "get_connection_context") {
        return reply({
          structuredContent: {
            actor,
            workspace: { id: workspaceId, name: "Floothink", role: "admin" },
            scopes: ["profile:read", "projects:read", "workload:read", "holidays:read"],
          },
        });
      }
      if (name === "get_dashboard_workload") {
        return reply({
          structuredContent: {
            workspaceId,
            data: {
              workloads: [{
                userId: "u-dev", userName: "Dina Putri", role: "member", taskCount: 3,
                todoHours: 4, inProgressHours: 10, internalReviewHours: 2, clientReviewHours: 0,
                completedHours: 28, activeHours: 12, remainingHours: 16, totalCapacity: 140,
                utilizationPercentage: 28, unavailableReason: "leave",
                todoCount: 1, inProgressCount: 1, internalReviewCount: 0, clientReviewCount: 0, completedCount: 1,
              }],
              settings: { workingHoursPerDay: 7.5, workingDaysPerMonth: 21, totalMonthlyHours: 157.5, mode: "monthly" },
              timeDataAvailable: false,
            },
          },
        });
      }
      if (name === "list_persisted_public_holidays") {
        return reply({
          structuredContent: {
            workspaceId,
            data: { items: [{ id: 1, date: "2026-12-25", name: "Christmas Day" }], hasMore: false },
          },
        });
      }
      throw Error(`Unexpected tool ${name}`);
    }));

    const workload = await readKlaarinWorkloadSnapshot(jwt, workspaceId, {
      mode: "monthly", periodFrom: "2026-12-01", periodTo: "2026-12-31", teamIds: [10, 11],
    });
    expect(workload.timeDataAvailable).toBe(false);
    expect(workload.settings.workingHoursPerDay).toBe(7.5);
    expect(workload.workloads[0]?.unavailableReason).toBe("leave");

    const holidays = await readKlaarinPersistedHolidays(jwt, workspaceId, { from: "2026-12-01", to: "2026-12-31" });
    expect(holidays).toEqual([{ id: "1", date: "2026-12-25", name: "Christmas Day" }]);
    expect(operations).not.toContain("initialize_public_holidays");
  });
});
