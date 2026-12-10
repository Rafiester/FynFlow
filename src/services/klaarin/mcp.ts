import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  connectionDetails, klaarinReadTools, klaarinScopes, projectPage,
  type KlaarinPreviewProject,
} from "@/features/klaarin/connection-model";
import { KlaarinFailure, klaarinResource, providerFailure } from "./oauth";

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
};

function decode<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new KlaarinFailure("response");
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

export async function readKlaarin(
  token: string,
  expectedWorkspaceId: string,
  mode: "test" | "projects",
) {
  if (typeof window !== "undefined") throw new KlaarinFailure("configuration");
  const started = performance.now();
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
      if (result.isError) {
        switch (providerIssue.safeParse(result.structuredContent).data?.error.code) {
          case "INSUFFICIENT_SCOPE":
          case "FORBIDDEN":
          case "UNKNOWN_TOOL":
            throw new KlaarinFailure("permissions");
          case "RATE_LIMITED":
            throw new KlaarinFailure("quota");
          default:
            throw new KlaarinFailure("provider");
        }
      }
      return result.structuredContent;
    }

    const context = decode(identity, await call("get_connection_context", {}));
    if (context.workspace.id !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
    const allowed: readonly string[] = klaarinScopes;
    if (!allowed.every((scope) => context.scopes.includes(scope)) ||
        context.scopes.some((scope) => !allowed.includes(scope)))
      throw new KlaarinFailure("permissions");
    const projects = new Map<number, KlaarinPreviewProject>();
    cursors.clear();
    cursor = undefined;
    do {
      const page: z.infer<typeof projectPage> = decode(
        projectPage,
        await call("list_projects", { limit: mode === "test" ? 1 : 100, cursor }),
      );
      if (page.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
      if (mode === "test") break;
      for (const item of page.items) projects.set(item.id, item);
      if (!page.hasMore) break;
      if (!page.nextCursor || cursors.has(page.nextCursor)) throw new KlaarinFailure("response");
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
        checkedAt: new Date().toISOString(),
        responseTimeMs: Math.round(performance.now() - started),
      }),
      projects: [...projects.values()],
    };
  } catch (error) {
    if (error instanceof KlaarinFailure) throw error;
    if (signal.aborted || (error instanceof McpError && error.code === ErrorCode.RequestTimeout))
      throw new KlaarinFailure("timeout");
    if (error instanceof StreamableHTTPError) throw providerFailure(error.code);
    throw new KlaarinFailure("provider");
  } finally {
    await transport.close().catch(() => {});
  }
}
