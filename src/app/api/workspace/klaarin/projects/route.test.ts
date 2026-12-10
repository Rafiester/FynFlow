import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  read: vi.fn(),
  sync: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
  register: vi.fn(),
  ignore: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
}));

vi.mock("@/services/klaarin/project-directory", () => ({
  readKlaarinProjectDirectory: mocks.read,
  syncKlaarinProjectDirectory: mocks.sync,
  linkKlaarinProject: mocks.link,
  unlinkKlaarinProject: mocks.unlink,
  registerKlaarinProject: mocks.register,
  setKlaarinProjectIgnored: mocks.ignore,
}));

const origin = "https://fynflow.example.test";
const endpoint = `${origin}/api/workspace/klaarin/projects`;
const post = (body: unknown, requestOrigin = origin) =>
  new NextRequest(endpoint, {
    method: "POST",
    headers: { origin: requestOrigin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

afterEach(() => {
  vi.resetAllMocks();
});

it("allows active non-admin read of workspace project mappings while restricting mutations to administrators", async () => {
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "pm-1", role: "project_manager" } });
  mocks.read.mockResolvedValue({
    total: 2,
    linked: 1,
    unlinked: 1,
    suggested: 0,
    ignored: 0,
    unavailableOrArchived: 0,
    lastSyncedAt: "2026-12-10T02:00:00Z",
    items: [{ externalProjectId: 8, name: "Secret External Only" }],
    workspaceProjects: [{ projectId: "p1", sourceClassification: "Excel + Klaarin", mappingStatus: "mapped" }],
    history: [{ id: "run-1" }],
  });

  const getRes = await GET();
  expect(getRes.status).toBe(200);
  const body = await getRes.json();
  expect(body.workspaceProjects).toHaveLength(1);
  expect(body.items).toEqual([]); // Unlinked external list & history omitted for non-admin

  mocks.auth.mockResolvedValue({ ok: false, status: 403, error: "Insufficient permissions." });
  const postRes = await POST(post({ action: "sync" }));
  expect(postRes.status).toBe(403);
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("enforces origin checks and dispatches sync, link, register (hidden by default), unlink, and ignore actions", async () => {
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "admin-1", role: "administrator" } });
  mocks.read.mockResolvedValue({ total: 1, linked: 1, items: [], workspaceProjects: [], history: [] });

  expect((await POST(post({ action: "sync" }, "https://evil.example.test"))).status).toBe(403);
  expect(mocks.sync).not.toHaveBeenCalled();

  expect((await POST(post({ action: "sync" }))).status).toBe(200);
  expect(mocks.sync).toHaveBeenCalledWith("admin-1");

  expect((await POST(post({ action: "register", externalProjectId: 8 }))).status).toBe(200);
  expect(mocks.register).toHaveBeenCalledWith({
    externalProjectId: 8,
    userId: "admin-1",
    name: undefined,
    code: undefined,
    inMasterTimeline: false,
  });

  expect((await POST(post({ action: "link", projectId: "p1", externalProjectId: 9, confirmReplaceExternalId: 8 }))).status).toBe(200);
  expect(mocks.link).toHaveBeenCalledWith({
    projectId: "p1",
    externalProjectId: 9,
    userId: "admin-1",
    confirmReplaceExternalId: 8,
  });

  expect((await POST(post({ action: "unlink", projectId: "p1", externalProjectId: 9 }))).status).toBe(200);
  expect(mocks.unlink).toHaveBeenCalledWith({ projectId: "p1", externalProjectId: 9 });

  expect((await POST(post({ action: "ignore", externalProjectId: 12, ignored: true }))).status).toBe(200);
  expect(mocks.ignore).toHaveBeenCalledWith({ externalProjectId: 12, ignored: true, userId: "admin-1" });
});
