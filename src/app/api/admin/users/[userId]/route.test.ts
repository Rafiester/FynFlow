import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DELETE } from "./route";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  createAdmin: vi.fn(),
  readProfile: vi.fn(),
  countOthers: vi.fn(),
  hardDelete: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.authorize,
  createSupabaseAdminClient: mocks.createAdmin,
}));

const actor = "033725e0-13fd-4f17-8a2a-2049449c8831";
const target = "6544b3cd-9671-42f2-b0e6-76bb59454c90";
const email = "target@example.invalid";

function remove(userId = target, confirmation = email) {
  return DELETE(
    new NextRequest(`http://localhost/api/admin/users/${userId}`, {
      method: "DELETE",
      body: JSON.stringify({ email: confirmation }),
    }),
    { params: Promise.resolve({ userId }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ ok: true, user: { id: actor, fullName: "Admin" } });
  mocks.readProfile.mockResolvedValue({
    data: { email, role: "management_viewer", status: "active" },
  });
  mocks.countOthers.mockResolvedValue({ count: 1 });
  mocks.hardDelete.mockResolvedValue({ error: null });
  mocks.audit.mockResolvedValue({ error: null });
  mocks.createAdmin.mockReturnValue({
    auth: { admin: { deleteUser: mocks.hardDelete } },
    from: (table: string) =>
      table === "audit_logs" ? { insert: mocks.audit } : {
        select: (_fields: string, options?: { head: boolean }) =>
          options?.head
            ? { eq: () => ({ eq: () => ({ neq: mocks.countOthers }) }) }
            : { eq: () => ({ maybeSingle: mocks.readProfile }) },
      },
  });
});

it.each(["active", "deactivated", "invited"])("hard-deletes an %s account", async (status) => {
  mocks.readProfile.mockResolvedValue({ data: { email, role: "management_viewer", status } });
  const response = await remove();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ deleted: true });
  expect(mocks.authorize).toHaveBeenCalledWith(["administrator"]);
  expect(mocks.hardDelete).toHaveBeenCalledWith(target, false);
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "user_deleted" }));
});

it("blocks unauthorized requests before creating a privileged client", async () => {
  mocks.authorize.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
  expect((await remove()).status).toBe(403);
  expect(mocks.createAdmin).not.toHaveBeenCalled();
});

it("blocks self-deletion and mismatched confirmation", async () => {
  expect((await remove(actor.toUpperCase())).status).toBe(400);
  expect((await remove(target, "wrong@example.invalid")).status).toBe(400);
  expect(mocks.hardDelete).not.toHaveBeenCalled();
});

it("blocks deletion of the last active Administrator", async () => {
  mocks.readProfile.mockResolvedValue({ data: { email, role: "administrator", status: "active" } });
  mocks.countOthers.mockResolvedValue({ count: 0 });
  expect((await remove()).status).toBe(409);
  expect(mocks.hardDelete).not.toHaveBeenCalled();
});

it("reports an Auth failure with the profile still present", async () => {
  mocks.hardDelete.mockResolvedValue({ error: new Error("Unavailable") });
  expect((await remove()).status).toBe(503);
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("reconciles a lost Auth response and accepts a subsequent retry", async () => {
  mocks.hardDelete.mockRejectedValue(new Error("Lost response"));
  mocks.readProfile.mockResolvedValueOnce({ data: { email, role: "management_viewer", status: "active" } });
  mocks.readProfile.mockResolvedValue({ data: null });
  expect((await remove()).status).toBe(200);
  expect((await remove()).status).toBe(200);
  expect(mocks.hardDelete).toHaveBeenCalledTimes(1);
});

it("reports audit failure separately from completed deletion", async () => {
  mocks.audit.mockRejectedValue(Error("Unavailable"));
  const response = await remove();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ deleted: true, warning: expect.any(String) });
});
