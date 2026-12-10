import { createClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import configure from "../../../../../next.config";
import { PHASE_PRODUCTION_SERVER } from "next/constants";
import { GET as recover } from "../backup/route";
import { POST } from "./route";
import { importOptions, planImport } from "@/features/excel/import-plan";
import type { importDelta } from "@/features/excel/import-delta";
import { parseTimeline } from "@/features/excel/parse-timeline";
import { emptyWorkspace } from "@/lib/persistence/workspace";
import type { ReportingDataset, UserRole } from "@/types/domain";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  auth: vi.fn(),
  load: vi.fn(),
  disk: vi.fn(() => {
    throw Error("Persistent filesystem unavailable");
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mocks.admin,
  requireActiveUser: mocks.auth,
}));
vi.mock("@/services/local/data-directory", () => ({ dataDirectory: mocks.disk }));
vi.mock("@/services/supabase/workspace-service", async (original) => ({
  ...(await original<typeof import("@/services/supabase/workspace-service")>()),
  loadSharedWorkspaceDataset: mocks.load,
}));

const app = "https://fynflow.example.test";
const supabase = "https://supabase.example.test";
const actor = "fixture-admin";
let baseline: ReportingDataset;
let workspace: ReportingDataset;
let bytes: Buffer;
let fingerprint: string;
let stateRevision: number;
let objects: Map<string, string>;
let batches: Map<string, { id: string; imported_at: string; details: unknown }>;
let calls: string[];
let role: UserRole | null;
let uploadFails: boolean;
let corruptDownload: boolean;
let bucketPublic: boolean;
let storageFailure: "missing" | "denied" | "download" | null;
let raceAtCommit: boolean;
let loseCommitResponse: boolean;
let hideAuditBatch: boolean;

async function workbook(count: number, secondWeek?: number) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Timeline");
  sheet.addRows([
    ["Project", "Activity", "Status", "Notes", "May 2031"],
    [null, null, null, null, "W1", "W2"],
    ["Fixture", "Review", null, null, count, secondWeek],
  ]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

beforeAll(async () => {
  const initial = await parseTimeline(await workbook(5, 6), "baseline.xlsx");
  baseline = planImport(
    emptyWorkspace(), initial, importOptions.parse({}), "administrator", actor,
  ).next;
  bytes = await workbook(9);
  fingerprint = (await parseTimeline(bytes, "fixture.xlsx")).fingerprint;
});

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("WORKSPACE_DATA_DIR", undefined);
  vi.stubEnv("WORKSPACE_SNAPSHOT_BACKEND", undefined);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", app);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", supabase);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_fixture");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  vi.stubEnv("MAILJET_CREDENTIAL_ENCRYPTION_KEY", "fixture-mailjet-encryption-key");
  workspace = structuredClone(baseline);
  stateRevision = 1;
  objects = new Map();
  batches = new Map();
  calls = [];
  role = "administrator";
  uploadFails = false;
  corruptDownload = false;
  bucketPublic = false;
  storageFailure = null;
  raceAtCommit = false;
  loseCommitResponse = false;
  hideAuditBatch = false;
  const client = createClient(supabase, "sb_secret_fixture", {
    global: { fetch: fixtureFetch },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  mocks.admin.mockReturnValue(client);
  mocks.auth.mockImplementation(async (roles: UserRole[]) => {
    if (!role) return { ok: false, status: 401, error: "Authentication required." };
    if (!roles.includes(role)) return { ok: false, status: 403, error: "Insufficient permissions." };
    return { ok: true, user: { id: actor, status: "active", role }, supabase: client };
  });
  mocks.load.mockImplementation(async () => structuredClone(workspace));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

async function fixtureFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input));
  const path = url.pathname;
  const headers = new Headers(init?.headers);
  expect(headers.get("apikey")).toBe("sb_secret_fixture");
  if (path.endsWith("/timeline_import_revision"))
    return Response.json(`timeline-${stateRevision}`);
  if (path.endsWith("/workspace_records_revision"))
    return Response.json(`workspace-${stateRevision}`);
  if (path.endsWith("/bucket/workspace-snapshots")) {
    if (storageFailure === "missing")
      return Response.json({ statusCode: "404", message: "Bucket not found" }, { status: 400 });
    if (storageFailure === "denied")
      return Response.json({ code: "AccessDenied", message: "private/fixture/path" }, { status: 403 });
    return Response.json({ id: "workspace-snapshots", public: bucketPublic });
  }
  if (path.startsWith("/storage/v1/object/")) {
    const object = path.replace(/^\/storage\/v1\/object\/(authenticated\/)?workspace-snapshots\//, "");
    expect(object).toMatch(/^v1\/default\/excel-import\/[a-f0-9]{64}\.json$/);
    if (init?.method === "POST") {
      calls.push("upload");
      expect(headers.get("x-upsert")).toBe("false");
      if (uploadFails) return Response.json({ message: "Unavailable" }, { status: 503 });
      if (objects.has(object))
        return Response.json({ code: "ResourceAlreadyExists", message: "Asset Already Exists" }, { status: 409 });
      expect(typeof init.body).toBe("string");
      objects.set(object, String(init.body));
      return Response.json({ Key: `workspace-snapshots/${object}` });
    }
    calls.push("download");
    if (storageFailure === "download")
      return Response.json({ code: "NoSuchKey", message: "private/fixture/path" }, { status: 404 });
    const saved = objects.get(object);
    if (!saved) return Response.json({ message: "Not found" }, { status: 404 });
    return new Response(corruptDownload ? saved.replace('"count":5', '"count":8') : saved);
  }
  if (path.includes("/rpc/apply_timeline_import")) {
    calls.push(path.endsWith("_with_removals") ? "replace" : "merge");
    const { expected, delta } = JSON.parse(String(init?.body)) as {
      expected: string;
      delta: ReturnType<typeof importDelta>;
    };
    if (raceAtCommit) stateRevision++;
    if (expected !== `timeline-${stateRevision}`)
      return Response.json({ code: "40001", message: "Workspace changed." }, { status: 409 });
    const updates = new Map(delta.entries.map((entry) => [entry.id, entry]));
    workspace.timelineEntries = workspace.timelineEntries
      .filter((entry) => !delta.remove.includes(entry.id))
      .map((entry) => {
        const update = updates.get(entry.id);
        return update ? { ...entry, excel: update.excel, importBatchId: delta.batch.id } : entry;
      });
    batches.set(delta.batch.id, {
      id: delta.batch.id,
      imported_at: "2031-05-01T00:00:00Z",
      details: delta.batch.details,
    });
    stateRevision++;
    return loseCommitResponse
      ? Response.json({ message: "Gateway timeout" }, { status: 504 })
      : new Response(null, { status: 204 });
  }
  if (path.endsWith("/import_batches")) {
    calls.push("verify");
    const id = url.searchParams.get("id")!.slice(3);
    expect(url.searchParams.get("imported_by")).toBe(`eq.${actor}`);
    const batch = hideAuditBatch ? undefined : batches.get(id);
    return Response.json(batch ? [batch] : []);
  }
  throw Error(`Unexpected fixture request ${path}`);
}

async function submit(action: string, revision = "timeline-1", replace = false, confirmed = true) {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], "fixture.xlsx"));
  form.set("action", action);
  form.set("revision", revision);
  form.set("fingerprint", fingerprint);
  form.set("options", JSON.stringify({ replace }));
  form.set("replaceConfirmed", confirmed ? "yes" : "no");
  return POST(new Request(`${app}/api/workspace/excel-import`, { method: "POST", body: form }));
}

describe("hosted Excel import with durable snapshots", () => {
  it.each([false, true])("verifies an immutable snapshot before committing (replace=%s)", async (replace) => {
    const preview = await submit("review");
    expect((await preview.json()).revision).toBe("timeline-1");
    expect(calls).toEqual([]);
    expect((await submit("snapshot", "timeline-1", replace)).ok).toBe(true);
    const savedCopy = [...objects.values()][0];
    const response = await submit("confirm", "timeline-1", replace);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(calls).toEqual(["upload", "download", "upload", "download", replace ? "replace" : "merge", "verify"]);
    expect(result.batch.id).toBe(result.snapshotId);
    expect(objects.size).toBe(1);
    expect([...objects.values()][0]).toBe(savedCopy);
    expect(JSON.parse(savedCopy!)).toMatchObject({
      format: "reporting-workspace/v1",
      counts: { projects: 1, timelineRows: 1, timelineEntries: 2 },
      snapshot: {
        workspaceId: "default",
        operationId: result.snapshotId,
        importRevision: "timeline-1",
        workspaceRevision: "workspace-1",
        mode: replace ? "replace" : "merge",
        scope: {
          projects: [{ id: baseline.projects[0]!.id, name: "Fixture" }],
          periods: [{ year: 2031, month: 5, week: 1 }, { year: 2031, month: 5, week: 2 }],
        },
      },
    });
    expect(savedCopy).not.toMatch(/sb_secret_fixture|fixture-mailjet-encryption-key/);
    expect(workspace.timelineEntries.map((entry) => [entry.id, entry.excel?.count])).toEqual([
      [baseline.timelineEntries[0]!.id, 9],
      ...(replace ? [] : [[baseline.timelineEntries[1]!.id, 6]]),
    ]);
    expect((await submit("confirm", "timeline-1", replace)).status).toBe(409);
    expect(objects.size).toBe(1);
    const repeat = await submit("confirm", "timeline-2", replace);
    expect(repeat.ok).toBe(true);
    expect((await repeat.json()).batch.details.counts).toMatchObject({
      projectsCreated: 0, groupsCreated: 0, activitiesCreated: 0,
      cellsCreated: 0, cellsUpdated: 0, cellsRemoved: 0,
    });

    const recovery = await recover(new Request(`${app}/api/workspace/backup?operation=${result.snapshotId}`));
    expect(recovery.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await recovery.text()).toBe(savedCopy);
    expect(mocks.disk).not.toHaveBeenCalled();
  });

  it.each([
    ["upload", "upload failed", "upload"],
    ["checksum", "integrity", "verify"],
    ["public bucket", "must be private", "bucket_lookup"],
    ["missing", "bucket is missing", "bucket_lookup"],
    ["denied", "denied access", "bucket_lookup"],
    ["download", "download the saved snapshot", "download"],
  ] as const)("stops before import and labels a %s failure", async (failure, message, stage) => {
    uploadFails = failure === "upload";
    corruptDownload = failure === "checksum";
    bucketPublic = failure === "public bucket";
    if (failure === "missing" || failure === "denied" || failure === "download")
      storageFailure = failure;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const response = await submit("confirm");
      expect(response.status).toBe(503);
      const result = await response.json();
      expect(result.error).toContain(message);
      expect(result.error).not.toContain("private/fixture/path");
      expect(warn).toHaveBeenCalledWith(
        "Excel pre-import snapshot failed", expect.objectContaining({ stage }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain("private/fixture/path");
      expect(calls).not.toContain("merge");
      expect(workspace).toEqual(baseline);
    } finally {
      warn.mockRestore();
    }
  });

  it("identifies a missing server key without contacting Storage", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", undefined);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", undefined);
    const result = await submit("confirm");
    expect(result.status).toBe(503);
    expect((await result.json()).error).toContain("SUPABASE_SECRET_KEY");
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it("identifies missing public project configuration before attempting auth", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", undefined);
    const result = await submit("confirm");
    expect(result.status).toBe(503);
    expect((await result.json()).error).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it("preserves data when the transactional revision check detects a race", async () => {
    expect((await submit("confirm", "timeline-1", true, false)).status).toBe(400);
    expect(objects.size).toBe(0);
    raceAtCommit = true;
    expect((await submit("confirm", "timeline-1", true)).status).toBe(409);
    expect(calls).toEqual(["upload", "download", "replace"]);
    expect(objects.size).toBe(1);
    expect(workspace).toEqual(baseline);
  });

  it("reads the audit record before reporting a result after a lost RPC response", async () => {
    loseCommitResponse = true;
    expect((await submit("confirm")).status).toBe(200);
    expect(calls.at(-1)).toBe("verify");
  });

  it("returns an unverified result when the audit row cannot be read", async () => {
    hideAuditBatch = true;
    expect((await submit("confirm")).status).toBe(503);
    expect(batches.size).toBe(1);
  });

  it.each(["project_manager", "management_viewer", null] as const)("blocks %s before accessing Storage", async (userRole) => {
    role = userRole;
    expect((await submit("snapshot")).status).toBe(role ? 403 : 401);
    expect((await submit("confirm")).status).toBe(role ? 403 : 401);
    const recovery = await recover(new Request(`${app}/api/workspace/backup?operation=${"a".repeat(64)}`));
    expect(recovery.status).toBe(role ? 403 : 401);
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it("starts without a local data directory on Vercel", () => {
    expect(() => configure(PHASE_PRODUCTION_SERVER)).not.toThrow();
    expect(mocks.disk).not.toHaveBeenCalled();
  });
});
