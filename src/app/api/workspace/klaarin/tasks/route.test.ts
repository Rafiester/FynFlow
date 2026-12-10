import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), read: vi.fn(), approve: vi.fn(), sync: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ requireActiveUser: mocks.auth }));
vi.mock("@/services/klaarin/task-directory", () => ({
  approveTaskProject: mocks.approve, readTaskDirectory: mocks.read, syncTaskProject: mocks.sync,
}));
const origin = "https://fynflow.example.test";
const endpoint = origin + "/api/workspace/klaarin/tasks";
const payload = { action: "sync", projectId: "fixture-project", scope: { deadlineFrom: "2026-12-01" } };
const post = (body: unknown, requestOrigin = origin) => new NextRequest(endpoint, {
  method: "POST", headers: { origin: requestOrigin }, body: JSON.stringify(body),
});
afterEach(() => vi.resetAllMocks());

it("requires Administrator access before reading or starting a task operation", async () => {
  mocks.auth.mockResolvedValue({ ok: false, status: 403, error: "Insufficient permissions." });
  expect((await GET(new NextRequest(endpoint))).status).toBe(403);
  expect((await POST(post(payload))).status).toBe(403);
  expect((await POST(post({ action: "approve", projectId: "fixture-project", externalProjectId: 9 }))).status).toBe(403);
  expect(mocks.auth.mock.calls).toEqual(Array.from({ length: 3 }, () => [["administrator"]]));
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.approve).not.toHaveBeenCalled();
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("rejects cross-origin requests and invalid deadline ranges", async () => {
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "fixture-admin" } });
  expect((await POST(post(payload, "https://elsewhere.example.test"))).status).toBe(403);
  expect((await POST(post({ ...payload, scope: { ...payload.scope, deadlineTo: "2026-11-30" } }))).status).toBe(400);
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("streams actual server progress and maps no projects implicitly", async () => {
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "fixture-admin" } });
  mocks.sync.mockImplementation(async (_project, _scope, _user, send) => {
    send({ status: "running", stage: "connecting", pages: 0 });
    send({ status: "running", stage: "retrieving", pages: 1, retrieved: 0 });
    send({ status: "succeeded", stage: "finished", pages: 1, retrieved: 0 });
  });
  const response = await POST(post({ ...payload, externalProjectId: 12345 }));
  const events = (await response.text()).trim().split("\n").map((event) => JSON.parse(event));
  expect(response.headers.get("content-type")).toBe("application/x-ndjson");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(events.map(({ run }) => run.stage)).toEqual(["connecting", "retrieving", "finished"]);
  expect(mocks.sync).toHaveBeenCalledWith("fixture-project", payload.scope, "fixture-admin", expect.any(Function));
  expect(mocks.approve).not.toHaveBeenCalled();
});
