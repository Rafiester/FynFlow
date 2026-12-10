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
import {
  dashboardTeamMembersResponseSchema, dashboardWorkloadResponseSchema, getTeamResponseSchema,
  listPersistedHolidaysEnvelopeSchema, listTeamsResponseSchema, listTimeReportEntriesEnvelopeSchema,
  type KlaarinDashboardWorkload, type KlaarinNormalizedHoliday, type KlaarinNormalizedTimeEntry,
} from "@/features/klaarin/workload-model";
import { resolveDescendantTeamIds, splitJakartaDateRange, toJakartaUtcRange } from "@/lib/calculations/klaarin-workload";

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
  list_teams: { offset?: number; limit?: number };
  get_team: { teamId: number };
  get_dashboard_team_options: Record<string, never>;
  get_dashboard_team_members: { teams?: string };
  list_time_report_entries: { taskId?: number; userIds?: string[]; projectIds?: number[]; startDate?: string; endDate?: string };
  get_dashboard_workload: { mode?: "daily" | "monthly"; project?: string; assignee?: string; team?: string; from?: string; to?: string };
  list_persisted_public_holidays: { from?: string; to?: string; offset?: number; limit?: number };
};
type Call = <N extends keyof ReadArgs>(name: N, args: ReadArgs[N]) => Promise<unknown>;
type AccessCapabilities = {
  tasks: boolean;
  archived: boolean;
  teams: boolean;
  dashboard: boolean;
  workload: boolean;
  time: boolean;
  timeReports: boolean;
  holidays: boolean;
};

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
  read: (call: Call, context: z.infer<typeof identity>, access: AccessCapabilities) => Promise<T>,
  totalTimeoutMs = 22_000,
) {
  if (typeof window !== "undefined") throw new KlaarinFailure("configuration");
  const signal = AbortSignal.timeout(totalTimeoutMs);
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
    const isPrivileged = ["owner", "admin", "administrator"].includes(context.workspace.role.toLowerCase());
    const isLeadOrPrivileged = isPrivileged || context.workspace.role.toLowerCase() === "lead";
    const taskAccess = advertised.has("list_tasks") && context.scopes.includes(klaarinTaskScope) && isPrivileged;
    const access: AccessCapabilities = {
      tasks: taskAccess,
      archived: taskAccess && advertised.has("list_archived_tasks"),
      teams: advertised.has("list_teams") && advertised.has("get_team") && context.scopes.includes("teams:read"),
      dashboard: advertised.has("get_dashboard_team_members") && context.scopes.includes("dashboard:read"),
      workload: advertised.has("get_dashboard_workload") && context.scopes.includes("workload:read"),
      time: context.scopes.includes("time:read"),
      timeReports: advertised.has("list_time_report_entries") && context.scopes.includes("time:reports:read") && isLeadOrPrivileged,
      holidays: advertised.has("list_persisted_public_holidays") && context.scopes.includes("holidays:read"),
    };
    return await read(call, context, access);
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
        grantedScopes: context.scopes,
        taskAccess: access.tasks,
        archivedTaskAccess: access.archived,
        taskScopeGranted: context.scopes.includes(klaarinTaskScope),
        teamAccess: access.teams && access.dashboard,
        timeAccess: access.time && access.timeReports,
        workloadAccess: access.workload,
        holidayAccess: access.holidays,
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

function chunkItems<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

export async function readKlaarinTeams(token: string, expectedWorkspaceId: string) {
  return withKlaarin(token, expectedWorkspaceId, async (call, _context, access) => {
    if (!access.teams) throw new KlaarinFailure("workload_access");
    const teamsMap = new Map<number, z.output<typeof listTeamsResponseSchema>["data"]["items"][number]>();
    for (let pageIndex = 0; pageIndex < 20; pageIndex++) {
      const offset = pageIndex * 100;
      const page = decode(
        listTeamsResponseSchema,
        await call("list_teams", { offset, limit: 100 }),
        "list_teams",
      );
      if (page.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
      for (const team of page.data.items) teamsMap.set(team.id, team);
      if (page.data.items.length < 100) break;
      if (pageIndex === 19) throw new KlaarinFailure("workload_limit");
    }

    const teams = [...teamsMap.values()];
    const memberships: { teamId: number; userId: string; role: string; joinedAt: string }[] = [];
    const membersMap = new Map<string, { externalUserId: string; displayName: string | null; workspaceRole: string | null; isActive: boolean }>();

    for (const team of teams) {
      const detail = decode(
        getTeamResponseSchema,
        await call("get_team", { teamId: team.id }),
        "get_team",
      );
      if (detail.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
      if (detail.data.members.length >= 100) {
        console.warn("[klaarin-mcp] team membership reached 100-item page cap", { teamId: team.id });
      }
      for (const member of detail.data.members) {
        memberships.push({
          teamId: detail.data.id,
          userId: member.userId,
          role: member.role,
          joinedAt: member.joinedAt,
        });
        if (!membersMap.has(member.userId)) {
          membersMap.set(member.userId, {
            externalUserId: member.userId,
            displayName: null,
            workspaceRole: null,
            isActive: false,
          });
        }
      }
    }

    if (access.dashboard && teams.length > 0) {
      const rootTeams = teams.filter((team) => team.parentId === null || !teamsMap.has(team.parentId));
      const rootIds = (rootTeams.length > 0 ? rootTeams : teams).map((team) => String(team.id));
      const batches: string[] = [];
      let current = "";
      for (const id of rootIds) {
        const candidate = current ? `${current},${id}` : id;
        if (candidate.length > 1200) {
          if (current) batches.push(current);
          current = id;
        } else {
          current = candidate;
        }
      }
      if (current) batches.push(current);

      for (const batch of batches) {
        const res = decode(
          dashboardTeamMembersResponseSchema,
          await call("get_dashboard_team_members", { teams: batch }),
          "get_dashboard_team_members",
        );
        if (res.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
        for (const user of res.data.users) {
          const existing = membersMap.get(user.id);
          membersMap.set(user.id, {
            externalUserId: user.id,
            displayName: user.name ?? existing?.displayName ?? null,
            workspaceRole: existing?.workspaceRole ?? null,
            isActive: true,
          });
        }
      }
    }

    if (access.workload) {
      const workload = decode(
        dashboardWorkloadResponseSchema,
        await call("get_dashboard_workload", { mode: "monthly" }),
        "get_dashboard_workload",
      );
      if (workload.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
      for (const row of workload.data.workloads) {
        const existing = membersMap.get(row.userId);
        membersMap.set(row.userId, {
          externalUserId: row.userId,
          displayName: row.userName ?? existing?.displayName ?? null,
          workspaceRole: row.role || existing?.workspaceRole || null,
          isActive: true,
        });
      }
    }

    return {
      teams,
      memberships,
      members: [...membersMap.values()],
      resolvedDescendantMap: Object.fromEntries(
        teams.map((team) => [team.id, resolveDescendantTeamIds(
          teams.map((t) => ({ external_team_id: t.id, parent_team_id: t.parentId })),
          [team.id],
        )]),
      ),
    };
  }, 45_000);
}

export async function readKlaarinTimeReportEntries(
  token: string,
  expectedWorkspaceId: string,
  params: { periodFrom: string; periodTo: string; userIds?: string[]; projectIds?: number[] },
  onProgress?: (pages: number, retrieved: number) => Promise<void>,
): Promise<{ entries: KlaarinNormalizedTimeEntry[]; pages: number }> {
  return withKlaarin(token, expectedWorkspaceId, async (call, _context, access) => {
    if (!access.timeReports) throw new KlaarinFailure("workload_access");
    const entriesById = new Map<number, KlaarinNormalizedTimeEntry>();
    let pages = 0;

    const userBatches: (string[] | undefined)[] = params.userIds?.length
      ? chunkItems(params.userIds, 100)
      : [undefined];
    const projectBatches: (number[] | undefined)[] = params.projectIds?.length
      ? chunkItems(params.projectIds, 100)
      : [undefined];

    async function fetchWindow(
      from: string,
      to: string,
      userIds: string[] | undefined,
      projectIds: number[] | undefined,
      depth = 0,
    ): Promise<void> {
      if (pages >= 120) throw new KlaarinFailure("workload_limit");
      const { startIso, endIso } = toJakartaUtcRange(from, to);
      const envelope = decode(
        listTimeReportEntriesEnvelopeSchema,
        await call("list_time_report_entries", {
          ...(userIds ? { userIds } : {}),
          ...(projectIds ? { projectIds } : {}),
          startDate: startIso,
          endDate: endIso,
        }),
        "list_time_report_entries",
      );
      if (envelope.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");

      if (envelope.data.truncated) {
        if (from < to && depth < 6) {
          const days = splitJakartaDateRange(from, to, 1);
          const mid = Math.ceil(days.length / 2);
          await fetchWindow(days[0]!.from, days[mid - 1]!.to, userIds, projectIds, depth + 1);
          await fetchWindow(days[mid]!.from, days[days.length - 1]!.to, userIds, projectIds, depth + 1);
          return;
        }
        if (userIds && userIds.length > 1) {
          const mid = Math.ceil(userIds.length / 2);
          await fetchWindow(from, to, userIds.slice(0, mid), projectIds, depth + 1);
          await fetchWindow(from, to, userIds.slice(mid), projectIds, depth + 1);
          return;
        }
        if (projectIds && projectIds.length > 1) {
          const mid = Math.ceil(projectIds.length / 2);
          await fetchWindow(from, to, userIds, projectIds.slice(0, mid), depth + 1);
          await fetchWindow(from, to, userIds, projectIds.slice(mid), depth + 1);
          return;
        }
        throw new KlaarinFailure("workload_limit");
      }

      for (const entry of envelope.data.items) {
        entriesById.set(entry.id, entry);
      }
      pages += 1;
      await onProgress?.(pages, entriesById.size);
    }

    const dateChunks = splitJakartaDateRange(params.periodFrom, params.periodTo, 7);
    for (const chunk of dateChunks) {
      for (const userBatch of userBatches) {
        for (const projectBatch of projectBatches) {
          await fetchWindow(chunk.from, chunk.to, userBatch, projectBatch);
        }
      }
    }

    return { entries: [...entriesById.values()], pages };
  }, 50_000);
}

export async function readKlaarinWorkloadSnapshot(
  token: string,
  expectedWorkspaceId: string,
  params: { mode: "daily" | "monthly"; periodFrom: string; periodTo: string; teamIds?: number[]; externalProjectId?: number },
): Promise<KlaarinDashboardWorkload> {
  return withKlaarin(token, expectedWorkspaceId, async (call, _context, access) => {
    if (!access.workload) throw new KlaarinFailure("workload_access");
    const teamParam = params.teamIds?.length ? params.teamIds.join(",") : undefined;
    if (teamParam && teamParam.length > 1200) throw new KlaarinFailure("workload_limit");

    const response = decode(
      dashboardWorkloadResponseSchema,
      await call("get_dashboard_workload", {
        mode: params.mode,
        from: params.periodFrom,
        to: params.periodTo,
        ...(teamParam ? { team: teamParam } : {}),
        ...(params.externalProjectId ? { project: String(params.externalProjectId) } : {}),
      }),
      "get_dashboard_workload",
    );
    if (response.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
    return response.data;
  });
}

export async function readKlaarinPersistedHolidays(
  token: string,
  expectedWorkspaceId: string,
  params: { from?: string; to?: string },
): Promise<KlaarinNormalizedHoliday[]> {
  return withKlaarin(token, expectedWorkspaceId, async (call, _context, access) => {
    if (!access.holidays) throw new KlaarinFailure("workload_access");
    const holidays = new Map<string, KlaarinNormalizedHoliday>();
    for (let pageIndex = 0; pageIndex < 10; pageIndex++) {
      const offset = pageIndex * 100;
      const envelope = decode(
        listPersistedHolidaysEnvelopeSchema,
        await call("list_persisted_public_holidays", {
          ...(params.from ? { from: params.from } : {}),
          ...(params.to ? { to: params.to } : {}),
          offset,
          limit: 100,
        }),
        "list_persisted_public_holidays",
      );
      if (envelope.workspaceId !== expectedWorkspaceId) throw new KlaarinFailure("workspace");
      for (const holiday of envelope.data.items) {
        holidays.set(`${holiday.date}:${holiday.name}`, holiday);
      }
      if (!envelope.data.hasMore && envelope.data.items.length < 100) break;
      if (pageIndex === 9) throw new KlaarinFailure("workload_limit");
    }
    return [...holidays.values()];
  });
}
