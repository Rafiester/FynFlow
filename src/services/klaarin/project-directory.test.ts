import { afterEach, describe, expect, it, vi } from "vitest";
import * as connection from "./connection";
import * as mcp from "./mcp";
import {
  linkKlaarinProject,
  registerKlaarinProject,
  setKlaarinProjectIgnored,
  syncKlaarinProjectDirectory,
  unlinkKlaarinProject,
} from "./project-directory";
import { KlaarinFailure } from "./oauth";

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mocks.admin,
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Phase 2B Klaarin project directory service", () => {
  it("synchronizes all external projects, marks missing ones unavailable without deleting mappings, and keeps task sync untouched", async () => {
    vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");

    const saved = {
      grant_id: crypto.randomUUID(),
      client_id: "c1",
      redirect_uri: "https://fynflow.example.test/api/workspace/klaarin/callback",
      access_ciphertext: "cipher",
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      last_success: {
        workspaceId: "cmp0x0j9s0002x8r21uuynchk",
        workspaceName: "Floothink",
        accountName: "Rafi",
        workspaceRole: "admin",
        tools: ["get_connection_context", "list_projects"] as ("get_connection_context" | "list_projects")[],
        checkedAt: new Date().toISOString(),
        responseTimeMs: 42,
      },
      checks: [],
    };
    vi.spyOn(connection, "savedKlaarinConnection").mockResolvedValue(saved);
    vi.spyOn(connection, "resolveKlaarinAccess").mockResolvedValue({ token: "tok-1", saved, refreshed: false });
    vi.spyOn(connection, "withKlaarinAccess").mockImplementation(async (s, _cfg, fn) => ({
      result: await fn("tok-1"),
      saved: s,
      refreshed: false,
    }));

    vi.spyOn(mcp, "readKlaarin").mockResolvedValue({
      details: saved.last_success,
      projects: [
        {
          id: 8,
          name: "Suzuki Web Maintenance V2",
          status: "in-progress",
          startDate: "2026-08-01",
          deadline: null,
          url: "https://klaarin.com/dashboard/tasks?project=8",
          createdAt: "2026-05-19T03:15:12.096Z",
          updatedAt: "2026-07-28T15:34:13.367Z",
        },
      ],
    });

    const upsertedRows: unknown[] = [];
    const markedUnavailableCalls: unknown[] = [];
    const renamedLinks: unknown[] = [];
    let finalRunPatch: Record<string, unknown> = {};

    mocks.admin.mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "klaarin_project_sync_runs") {
          return {
            update: vi.fn((patch: Record<string, unknown>) => {
              finalRunPatch = { ...finalRunPatch, ...patch };
              return {
                eq: vi.fn().mockReturnThis(),
                lte: vi.fn().mockResolvedValue({ error: null }),
                select: vi.fn().mockReturnThis(),
                single: vi.fn().mockResolvedValue({
                  data: {
                    id: "run-proj-1",
                    started_at: "2026-12-10T02:00:00Z",
                    finished_at: "2026-12-10T02:00:01Z",
                    status: "succeeded",
                    retrieved: 1,
                    inserted: 0,
                    updated: 1,
                    marked_unavailable: 1,
                    error: null,
                  },
                  error: null,
                }),
              };
            }),
            insert: vi.fn(() => ({
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: { id: "run-proj-1" }, error: null }),
            })),
          };
        }
        if (table === "klaarin_project_directory") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({
              data: [
                {
                  workspace_id: "cmp0x0j9s0002x8r21uuynchk",
                  external_project_id: 8,
                  name: "Suzuki Web Maintenance",
                  status: "in-progress",
                  start_date: "2026-08-01",
                  deadline: null,
                  url: "https://klaarin.com/dashboard/tasks?project=8",
                  external_created_at: null,
                  external_updated_at: null,
                  is_ignored: false,
                  ignored_at: null,
                  is_unavailable: false,
                  unavailable_at: null,
                  last_synced_at: "2026-12-09T02:00:00Z",
                },
                {
                  workspace_id: "cmp0x0j9s0002x8r21uuynchk",
                  external_project_id: 99,
                  name: "Disappeared Project",
                  status: "active",
                  start_date: null,
                  deadline: null,
                  url: null,
                  external_created_at: null,
                  external_updated_at: null,
                  is_ignored: true,
                  ignored_at: "2026-12-09T02:00:00Z",
                  is_unavailable: false,
                  unavailable_at: null,
                  last_synced_at: "2026-12-09T02:00:00Z",
                },
              ],
              error: null,
            }),
            upsert: vi.fn((rows: unknown[]) => {
              upsertedRows.push(...rows);
              return Promise.resolve({ error: null });
            }),
            update: vi.fn((patch: unknown) => {
              markedUnavailableCalls.push(patch);
              return {
                eq: vi.fn().mockReturnThis(),
                in: vi.fn().mockResolvedValue({ error: null }),
              };
            }),
          };
        }
        if (table === "klaarin_task_project_links") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({
              data: [{ project_id: "p-sis", external_project_id: 8, external_project_name: "Suzuki Web Maintenance" }],
              error: null,
            }),
            update: vi.fn((patch: unknown) => {
              renamedLinks.push(patch);
              const chain = {
                eq: vi.fn(() => chain),
                then: (resolve: (val: unknown) => void) => Promise.resolve({ error: null }).then(resolve),
              };
              return chain;
            }),
          };
        }
        throw Error(`Unexpected table ${table}`);
      }),
    });

    const res = await syncKlaarinProjectDirectory("admin-1");
    expect(res.status).toBe("succeeded");
    expect(upsertedRows).toHaveLength(1);
    expect(markedUnavailableCalls).toHaveLength(1);
    expect(renamedLinks).toEqual([{ external_project_name: "Suzuki Web Maintenance V2" }]);
    expect(finalRunPatch).toMatchObject({ retrieved: 1, inserted: 0, updated: 1, marked_unavailable: 1 });
  });

  it("registers Klaarin projects hidden from Master Timeline by default and enforces safe unlink / ignore conflict guards", async () => {
    vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
    vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");

    const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
    mocks.admin.mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "klaarin_project_directory") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { external_project_id: 22, name: "Star Industries Perkasa", status: "in-progress", is_unavailable: false },
              error: null,
            }),
          };
        }
        if (table === "projects") {
          return {
            select: vi.fn().mockResolvedValue({ data: [{ code: "SIS" }], error: null }),
          };
        }
        if (table === "klaarin_task_project_links") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: { project_id: "p-existing" }, error: null }),
          };
        }
        throw Error(`Unexpected table ${table}`);
      }),
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { data: { status: "ok" }, error: null };
      }),
    });

    const createdId = await registerKlaarinProject({ externalProjectId: 22, userId: "admin-1" });
    expect(createdId).toMatch(/^proj-klaarin-22-/);
    expect(rpcCalls[0]).toMatchObject({
      fn: "register_klaarin_project",
      args: {
        p_external_project_id: 22,
        p_code: "SIP",
        p_name: "Star Industries Perkasa",
        p_status: "active",
        p_in_master_timeline: false,
      },
    });

    await linkKlaarinProject({ projectId: "p-1", externalProjectId: 22, userId: "admin-1", confirmReplaceExternalId: 10 });
    expect(rpcCalls[1]?.fn).toBe("approve_klaarin_project_link");
    expect(rpcCalls[1]?.args.p_expected_replace_external_id).toBe(10);

    await unlinkKlaarinProject({ projectId: "p-1", externalProjectId: 22 });
    expect(rpcCalls[2]?.fn).toBe("unlink_klaarin_project_link");

    await expect(setKlaarinProjectIgnored({ externalProjectId: 22, ignored: true, userId: "admin-1" }))
      .rejects.toThrowError(KlaarinFailure);
  });
});
