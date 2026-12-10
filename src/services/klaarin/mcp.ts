import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  connectionDetails, klaarinGrantedScopes, klaarinReadTools, klaarinScopes, klaarinTaskScope, projectPage,
  type KlaarinPreviewProject,
} from "@/features/klaarin/connection-model";
import { KlaarinFailure, klaarinResource, providerFailure } from "./oauth";
import { archivedTaskPage, taskPage, type KlaarinTask, type TaskSyncScope } from "@/features/klaarin/task-model";

const identity = z.object({
  actor: z.object({ displayName: z.string().max(250).nullable() }),
  workspace: z.object({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(250),
    role: z.string().min(1).max(100),
  }),
  scopes: z.array(z.string().max(100)).max(100),
});
const providerIssue = z.object({ error: z.object({ code: z.string() }) });
type ReadArgs = {
  get_connection_context: Record<string, never>;
  list_projects: { limit: number; cursor?: string };
  list_tasks: TaskSyncScope & { projectId: number; mine: false; limit: number; cursor?: string };
  list_archived_tasks: ReadArgs["list_tasks"];
};
type Call = <N extends keyof ReadArgs>(name: N, args: ReadArgs[N]) => Promise<unknown>;

function extractStructuredPayload(result: Record<string, unknown>): unknown {
  if ("structuredContent" in result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  if ("content" in result && Array.isArray(result.content)) {
    for (const part of result.content) {
      if (part && typeof part === "object" && "type" in part && (part as { type?: unknown }).type === "text" &&
        "text" in part && typeof (part as { text?: unknown }).text === "string") {
        const raw = (part as { text: string }).text.trim();
        if (!raw) continue;
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          // Ignore non-JSON text blocks and continue checking remaining blocks.
        }
      }
    }
  }
  return undefined;
}

function decode<T extends z.ZodTypeAny>(schema: T, value: unknown, target: string): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 8).map((issue) => ({
      path: issue.path.join(".") || "(root)",
      code: issue.code,
    }));
    console.error("[klaarin-mcp] schema decode failure", { target, issues });
    throw new KlaarinFailure("response");
  }
  return parsed.data;
}

function boundedResponse(response: Response): Response {
  if (!response.body) return response;
  let bytes = 0;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > 2 * 1024 * 1024) throw new KlaarinFailure("response");
      controller.enqueue(chunk);
    },
  }));
  return new Response(body, { status: response.status, headers: response.headers });
}

async function withKlaarin<T>(
  token: string,
  expectedWorkspaceId: string,
  read: (call: Call, context: z.infer<typeof identity>, access: { tasks: boolean; archived: boolean }) => Promise<T>,
) {
  if (typeof window !== "undefined") throw new KlaarinFailure("configuration");
  const signal = AbortSignal.timeout(22_000);
  const options = { signal, timeout: 5_000 };
  let retried = false;
  const client = new Client({ name: "FynFlow", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(klaarinResource), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (url, init) => {
      if (String(url) !== klaarinResource) throw new KlaarinFailure("provider");
      const requestSignal = init?.signal ? AbortSignal.any([signal, init.signal]) : signal;
      const request = () => fetch(url, {
        ...init, signal: requestSignal, redirect: "error", cache: "no-store",
      });
      let response = await request();
      if (!retried && (response.status === 502 || response.status === 504)) {
        retried = true;
        await response.body?.cancel();
        await delay(200, undefined, { signal: requestSignal });
        response = await request();
      }
      return boundedResponse(response);
    },
  });
  try {
    await client.connect(transport, options);
    const advertised = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : {}, options);
      for (const tool of page.tools) advertised.add(tool.name);
      cursor = page.nextCursor;
      if (cursor && (cursors.has(cursor) || cursors.size >= 20))
        throw new KlaarinFailure("response");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    if (!klaarinReadTools.every((tool) => advertised.has(tool)))
      throw new KlaarinFailure("permissions");

    async function call<N extends keyof ReadArgs>(name: N, args: ReadArgs[N]) {
      const result = await client.callTool({ name, arguments: args }, undefined, options);
      const payload = extractStructuredPayload(result);
      if (result.isError) {
        const providerCode = providerIssue.safeParse(payload).data?.error.code;
        console.error("[klaarin-mcp] tool error response", { tool: name, code: providerCode ?? "unknown" });
        switch (providerCode) {
          case "INSUFFICIENT_SCOPE":
          case "FORBIDDEN":
          case "UNKNOWN_TOOL":
            throw new KlaarinFailure("permissions");
          case "UNAUTHORIZED":
          case "UNAUTHENTICATED":
          case "INVALID_TOKEN":
          case "EXPIRED_TOKEN":
            throw new KlaarinFailure("authentication");
          case "RATE_LIMITED":
            throw new KlaarinFailure("quota");
          default:
            throw new KlaarinFailure("provider");
        }
      }
      return payload;
    }

    const context = decode(identity, await call("get_connection_context", {}), "get_connection_context");
    if (context.workspace.id !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
    const allowed: readonly string[] = klaarinGrantedScopes;
    if (!klaarinScopes.every((scope) => context.scopes.includes(scope)) ||
        context.scopes.some((scope) => !allowed.includes(scope)))
      throw new KlaarinFailure("permissions");
    const taskAccess = advertised.has("list_tasks") && context.scopes.includes(klaarinTaskScope) &&
      ["owner", "admin", "administrator"].includes(context.workspace.role.toLowerCase());
    return await read(call, context, { tasks: taskAccess, archived: taskAccess && advertised.has("list_archived_tasks") });
  } catch (error) {
    if (error instanceof KlaarinFailure) throw error;
    if (signal.aborted || (error instanceof McpError && error.code === ErrorCode.RequestTimeout))
      throw new KlaarinFailure("timeout");
    if (error instanceof StreamableHTTPError) {
      console.error("[klaarin-mcp] http transport failure", { status: error.code });
      throw providerFailure(error.code);
    }
    console.error("[klaarin-mcp] unexpected transport failure", {
      name: error instanceof Error ? error.name : "unknown",
    });
    throw new KlaarinFailure("provider");
  } finally {
    await transport.close().catch(() => {});
  }
}

export async function readKlaarin(token: string, expectedWorkspaceId: string, mode: "test" | "projects") {
  const started = performance.now();
  return withKlaarin(token, expectedWorkspaceId, async (call, context, access) => {
    const projects = new Map<number, KlaarinPreviewProject>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page: z.infer<typeof projectPage> = decode(
        projectPage,
        await call("list_projects", { limit: mode === "test" ? 1 : 50, ...(cursor ? { cursor } : {}) }),
        "list_projects",
      );
      if (page.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
      if (page.filters && page.filters.query !== undefined && page.filters.query !== null) {
        console.error("[klaarin-mcp] unexpected list_projects filter response");
        throw new KlaarinFailure("response");
      }
      if (mode === "test") break;
      for (const item of page.items) projects.set(item.id, item);
      if (!page.hasMore) break;
      if (!page.nextCursor || cursors.has(page.nextCursor)) {
        console.error("[klaarin-mcp] invalid list_projects pagination cursor", { repeated: Boolean(page.nextCursor && cursors.has(page.nextCursor)) });
        throw new KlaarinFailure("response");
      }
      if (cursors.size >= 99) throw new KlaarinFailure("limit");
      cursors.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (cursor);
    return {
      details: decode(connectionDetails, {
        workspaceId: context.workspace.id,
        workspaceName: context.workspace.name,
        accountName: context.actor.displayName,
        workspaceRole: context.workspace.role,
        tools: klaarinReadTools,
        taskAccess: access.tasks,
        archivedTaskAccess: access.archived,
        taskScopeGranted: context.scopes.includes(klaarinTaskScope),
        checkedAt: new Date().toISOString(),
        responseTimeMs: Math.round(performance.now() - started),
      }, "connection_details"),
      projects: [...projects.values()],
    };
  });
}

export async function readKlaarinTasks(
  token: string,
  workspaceId: string,
  projectId: number,
  scope: TaskSyncScope,
  onPage: (pages: number, retrieved: number) => Promise<void>,
) {
  return withKlaarin(token, workspaceId, async (call, _context, access) => {
    if (!access.tasks) throw new KlaarinFailure("task_access");
    const tasks = new Map<number, KlaarinTask>();
    let pages = 0;
    let retrieved = 0;
    const sources = access.archived ? ["list_tasks", "list_archived_tasks"] as const : ["list_tasks"] as const;
    for (const source of sources) {
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        if (pages >= 50) throw new KlaarinFailure("task_limit");
        const response = await call(source, { ...scope, projectId, mine: false, limit: 100, ...(cursor ? { cursor } : {}) });
        const archived = source === "list_archived_tasks";
        const activePage = archived ? null : decode(taskPage, response, source);
        const page = activePage ?? decode(archivedTaskPage, response, source);
        if (page.workspaceId !== workspaceId) throw new KlaarinFailure("workspace");
        const filters = activePage?.filters;
        if (filters && (filters.mine || filters.projectId !== projectId || filters.query !== null ||
          filters.status !== null || filters.deadlineFrom !== (scope.deadlineFrom ?? null) ||
          filters.deadlineTo !== (scope.deadlineTo ?? null))) throw new KlaarinFailure("task_scope");
        for (const item of page.items) {
          if (item.projectId !== projectId) throw new KlaarinFailure("task_scope");
          const task = { ...item, archived };
          // Identical overlapping pages are safe. Conflicting copies make the sweep ambiguous.
          const previous = tasks.get(task.id);
          if (previous && JSON.stringify(previous) !== JSON.stringify(task)) throw new KlaarinFailure("response");
          tasks.set(task.id, task);
        }
        retrieved += page.items.length;
        await onPage(++pages, retrieved);
        if (!page.hasMore && page.nextCursor === null) break;
        if (!page.hasMore || !page.nextCursor || cursors.has(page.nextCursor))
          throw new KlaarinFailure("response");
        cursors.add(page.nextCursor);
        cursor = page.nextCursor;
      } while (cursor);
    }
    return [...tasks.values()];
  });
}
