import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  load: vi.fn(),
  creative: vi.fn(),
  set: vi.fn(),
  sync: vi.fn(),
  verify: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ requireActiveUser: mocks.auth }));
vi.mock("@/services/mailjet/workspace", () => ({
  loadMailjetWorkspace: mocks.load,
  loadMailjetCreative: mocks.creative,
  setMailjetConnection: mocks.set,
  syncMailjetCampaigns: mocks.sync,
  testMailjetConnection: mocks.verify,
}));

const request = (body: object) =>
  new NextRequest("http://localhost/api/workspace/mailjet", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
const credentials = { apiKey: "synthetic-key", secretKey: "synthetic-secret" };
const allow = (role: string, status = "active") =>
  mocks.auth.mockResolvedValue({ ok: true, user: { role, status } });

beforeEach(() => vi.resetAllMocks());

it("rejects unauthenticated and inactive callers before accessing Mailjet data", async () => {
  mocks.auth.mockResolvedValueOnce({
    ok: false,
    error: "Authentication required.",
    status: 401,
  });
  expect(
    (await GET(new NextRequest("http://localhost/api/workspace/mailjet")))
      .status,
  ).toBe(401);
  allow("administrator", "invited");
  expect((await POST(request({ action: "test", credentials }))).status).toBe(
    403,
  );
  expect(mocks.load).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
});

it("lets viewers read a period but only administrators configure and project managers or administrators sync", async () => {
  allow("management_viewer");
  mocks.load.mockResolvedValue({ status: { connected: false }, campaigns: [] });
  const read = await GET(
    new NextRequest("http://localhost/api/workspace/mailjet?period=2031-04"),
  );
  expect(read.status).toBe(200);
  expect(read.headers.get("cache-control")).toBe("no-store");
  expect(mocks.load).toHaveBeenCalledWith("2031-04");
  expect((await POST(request({ action: "sync" }))).status).toBe(403);
  allow("project_manager");
  expect((await POST(request({ action: "save", credentials }))).status).toBe(
    403,
  );
  expect((await POST(request({ action: "test", credentials }))).status).toBe(
    403,
  );
  expect((await POST(request({ action: "disconnect" }))).status).toBe(403);
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
  mocks.sync.mockResolvedValue(3);
  expect(
    (await POST(request({ action: "sync", period: "2031-04" }))).status,
  ).toBe(200);
  expect(mocks.sync).toHaveBeenCalledWith("2031-04", expect.any(Function));
});

it("returns only a confirmation after saving and sanitizes internal failures", async () => {
  allow("administrator");
  mocks.set.mockResolvedValue({ empty: false });
  const saved = await POST(request({ action: "save", credentials }));
  expect(await saved.json()).toEqual({ message: "Mailjet integration saved." });
  expect(mocks.set).toHaveBeenCalledWith(credentials);
  mocks.set.mockRejectedValue(new Error(credentials.secretKey));
  const failed = await POST(request({ action: "save", credentials }));
  expect(failed.status).toBe(500);
  expect(await failed.text()).not.toContain(credentials.secretKey);
});

it("validates campaign IDs and uses the authenticated workspace for creative retrieval", async () => {
  allow("management_viewer");
  mocks.creative.mockResolvedValue({
    status: "unavailable",
    reason: "No linked draft.",
  });
  expect(
    (
      await GET(
        new NextRequest(
          "http://localhost/api/workspace/mailjet?creative=invalid",
        ),
      )
    ).status,
  ).toBe(400);
  expect(mocks.creative).not.toHaveBeenCalled();
  const result = await GET(
    new NextRequest("http://localhost/api/workspace/mailjet?creative=10"),
  );
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(mocks.creative).toHaveBeenCalledWith("10", false);
});
