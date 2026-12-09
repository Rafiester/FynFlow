import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyWorkspace } from "@/lib/persistence/workspace";
import { GET, HEAD, PUT } from "./route";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  read: vi.fn(),
  revision: vi.fn(),
  save: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ requireActiveUser: mocks.authorize }));
vi.mock("@/services/local/local-workspace-dataset", () => ({
  allowsLocalWorkspace: () => false,
}));
vi.mock("@/services/supabase/workspace-service", () => ({
  loadSharedWorkspaceDataset: mocks.read,
  sharedRevision: mocks.revision,
  saveSharedWorkspaceDataset: mocks.save,
}));

const dataset = emptyWorkspace();
const url = "http://localhost/api/workspace/dataset";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ ok: true, user: { id: "user-a" }, supabase: {} });
  mocks.revision.mockResolvedValue("r1");
  mocks.read.mockResolvedValue(dataset);
});

describe("private workspace hydration", () => {
  it("returns a verified, private snapshot scoped to the signed-in account", async () => {
    const response = await GET(new NextRequest(url));
    expect(await response.json()).toEqual({
      dataset: JSON.parse(JSON.stringify(dataset)),
      revision: "r1",
      accountId: "user-a",
    });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.revision).toHaveBeenCalledTimes(2);
  });

  it("rejects changed data rather than returning a partial snapshot", async () => {
    mocks.revision.mockResolvedValueOnce("r1").mockResolvedValueOnce("r2");
    expect((await GET(new NextRequest(url))).status).toBe(409);
  });

  it("checks the revision without loading the dataset", async () => {
    const response = await HEAD();
    expect(response.headers.get("X-Workspace-Revision")).toBe("r1");
    expect(response.headers.get("X-Workspace-Account")).toBe("user-a");
    expect(await response.text()).toBe("");
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("protects both reads and checks without a session", async () => {
    mocks.authorize.mockResolvedValue({ ok: false, status: 401, error: "Authentication required." });
    expect((await HEAD()).status).toBe(401);
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect(mocks.revision).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("blocks queued writes created under another account", async () => {
    const response = await PUT(new NextRequest(url, {
      method: "PUT",
      body: JSON.stringify({ dataset, expectedAccountId: "user-b", expectedWorkspaceUpdatedAt: "r1" }),
    }));
    expect(response.status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
