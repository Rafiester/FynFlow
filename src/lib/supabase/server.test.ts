import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireActiveUser } from "./server";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  readProfile: vi.fn(),
  activateProfile: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: vi.fn().mockResolvedValue({}) }));
vi.mock("./secret", () => ({ getSupabaseSecretKey: () => "fixture-secret" }));
vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBoundaryStatus: () => ({ configured: true }),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: mocks.getUser },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.readProfile }) }),
    }),
  }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      update: () => ({
        eq: () => ({
          eq: () => ({ select: () => ({ maybeSingle: mocks.activateProfile }) }),
        }),
      }),
    }),
  }),
}));

const administrator = {
  id: "fixture-admin",
  email: "admin@example.invalid",
  full_name: "Fixture Administrator",
  role: "administrator",
  status: "active",
  created_at: "2026-12-09T00:00:00Z",
  updated_at: "2026-12-09T00:00:00Z",
};

describe("Administrator authorization", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: administrator.id } } });
    mocks.readProfile.mockResolvedValue({ data: administrator });
  });

  it("allows an active Administrator", async () => {
    await expect(requireActiveUser(["administrator"])).resolves.toMatchObject({
      ok: true,
      user: { role: "administrator", status: "active" },
    });
  });

  it.each(["project_manager", "management_viewer"])("denies a %s", async (role) => {
    mocks.readProfile.mockResolvedValue({ data: { ...administrator, role } });
    await expect(requireActiveUser(["administrator"])).resolves.toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it("denies a deactivated Administrator", async () => {
    mocks.readProfile.mockResolvedValue({
      data: { ...administrator, status: "deactivated" },
    });
    await expect(requireActiveUser(["administrator"])).resolves.toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it("denies an invited Administrator when activation fails", async () => {
    mocks.readProfile.mockResolvedValue({
      data: { ...administrator, status: "invited" },
    });
    mocks.activateProfile.mockResolvedValue({ data: null });
    await expect(requireActiveUser(["administrator"])).resolves.toMatchObject({
      ok: false,
    });
  });

  it("allows an invited Administrator once activation succeeds", async () => {
    mocks.readProfile.mockResolvedValue({
      data: { ...administrator, status: "invited" },
    });
    mocks.activateProfile.mockResolvedValue({ data: administrator });
    await expect(requireActiveUser(["administrator"])).resolves.toMatchObject({
      ok: true,
      user: { status: "active" },
    });
  });
});
