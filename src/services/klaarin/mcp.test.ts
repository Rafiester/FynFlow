import { afterEach, describe, expect, it, vi } from "vitest";
import { readKlaarin, readKlaarinTasks } from "./mcp";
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
  const taskEnabledScope = `${scope} tasks:read`;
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
        scope: taskEnabledScope, token_endpoint_auth_method: "none",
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
  expect(authorization.searchParams.get("scope")).toBe(taskEnabledScope);
  expect(authorization.searchParams.get("state")).toBe(pending.state);
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url).not.toContain(pending.verifier);
  await expect(exchangeAuthorizationCode("fixture-code", pending, redirectUri)).resolves.toMatchObject({ token: jwt });
});
