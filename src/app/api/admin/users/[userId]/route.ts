import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import type { AccountStatus, UserProfile, UserRole } from "@/types/domain";

const patchUserSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_profile"),
    fullName: z.string().trim().min(2, "Full name is required.").max(120),
    role: z.enum(["administrator", "project_manager", "management_viewer"]),
  }),
  z.object({ action: z.literal("deactivate") }),
  z.object({ action: z.literal("reactivate") }),
  z.object({ action: z.literal("resend_invite") }),
  z.object({ action: z.literal("send_password_reset") }),
]);

function mapProfileRow(row: {
  id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
  created_at: string;
  updated_at: string;
}): UserProfile {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role as UserRole,
    status: row.status as AccountStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getAppOrigin(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.replace(/\/$/, "");
  }
  return new URL(request.url).origin;
}

async function countOtherActiveAdmins(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  excludeUserId: string
): Promise<number> {
  const { count, error } = await admin
    .from("user_profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "administrator")
    .eq("status", "active")
    .neq("id", excludeUserId);

  if (error) {
    throw new Error(error.message);
  }
  return count ?? 0;
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { userId } = await context.params;
  if (!userId) {
    return NextResponse.json({ error: "User ID is required." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = patchUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request." },
      { status: 400 }
    );
  }

  try {
    const admin = createSupabaseAdminClient();
    const { data: targetRow, error: fetchError } = await admin
      .from("user_profiles")
      .select("id, email, full_name, role, status, created_at, updated_at")
      .eq("id", userId)
      .maybeSingle();

    if (fetchError || !targetRow) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const input = parsed.data;

    if (input.action === "update_profile") {
      if (userId === auth.user.id && input.role !== auth.user.role) {
        return NextResponse.json(
          { error: "You cannot change your own role." },
          { status: 400 }
        );
      }

      if (
        targetRow.role === "administrator" &&
        targetRow.status === "active" &&
        input.role !== "administrator"
      ) {
        const otherAdmins = await countOtherActiveAdmins(admin, userId);
        if (otherAdmins === 0) {
          return NextResponse.json(
            { error: "Cannot demote the last active Administrator." },
            { status: 400 }
          );
        }
      }

      await admin.auth.admin.updateUserById(userId, {
        app_metadata: { app_role: input.role },
      });

      const { data: updated, error: updateErr } = await admin
        .from("user_profiles")
        .update({ full_name: input.fullName, role: input.role })
        .eq("id", userId)
        .select("id, email, full_name, role, status, created_at, updated_at")
        .single();

      if (updateErr || !updated) {
        return NextResponse.json(
          { error: updateErr?.message ?? "Failed to update user." },
          { status: 500 }
        );
      }

      await admin.from("audit_logs").insert({
        actor: auth.user.fullName,
        actor_user_id: auth.user.id,
        action: "user_updated",
        entity_type: "user",
        entity_id: userId,
        summary: `Updated user ${input.fullName} (${targetRow.email}) role to ${input.role}.`,
      });

      return NextResponse.json({ user: mapProfileRow(updated) });
    }

    if (input.action === "deactivate") {
      if (userId === auth.user.id) {
        return NextResponse.json(
          { error: "You cannot deactivate your own account." },
          { status: 400 }
        );
      }

      if (
        targetRow.role === "administrator" &&
        targetRow.status === "active"
      ) {
        const otherAdmins = await countOtherActiveAdmins(admin, userId);
        if (otherAdmins === 0) {
          return NextResponse.json(
            { error: "Cannot deactivate the last active Administrator." },
            { status: 400 }
          );
        }
      }

      // Ban login and update user_profiles status immediately (RLS blocks all reads/writes)
      await admin.auth.admin.updateUserById(userId, {
        ban_duration: "876000h",
      });

      const { data: updated, error: updateErr } = await admin
        .from("user_profiles")
        .update({ status: "deactivated" })
        .eq("id", userId)
        .select("id, email, full_name, role, status, created_at, updated_at")
        .single();

      if (updateErr || !updated) {
        return NextResponse.json(
          { error: updateErr?.message ?? "Failed to deactivate user." },
          { status: 500 }
        );
      }

      await admin.from("audit_logs").insert({
        actor: auth.user.fullName,
        actor_user_id: auth.user.id,
        action: "user_deactivated",
        entity_type: "user",
        entity_id: userId,
        summary: `Deactivated account for ${targetRow.full_name} (${targetRow.email}).`,
      });

      return NextResponse.json({ user: mapProfileRow(updated) });
    }

    if (input.action === "reactivate") {
      await admin.auth.admin.updateUserById(userId, {
        ban_duration: "none",
      });

      const { data: updated, error: updateErr } = await admin
        .from("user_profiles")
        .update({ status: "active" })
        .eq("id", userId)
        .select("id, email, full_name, role, status, created_at, updated_at")
        .single();

      if (updateErr || !updated) {
        return NextResponse.json(
          { error: updateErr?.message ?? "Failed to reactivate user." },
          { status: 500 }
        );
      }

      await admin.from("audit_logs").insert({
        actor: auth.user.fullName,
        actor_user_id: auth.user.id,
        action: "user_reactivated",
        entity_type: "user",
        entity_id: userId,
        summary: `Reactivated account for ${targetRow.full_name} (${targetRow.email}).`,
      });

      return NextResponse.json({ user: mapProfileRow(updated) });
    }

    const origin = getAppOrigin(request);

    if (input.action === "resend_invite") {
      if (targetRow.status !== "invited") {
        return NextResponse.json(
          { error: "Only pending invited users can receive a re-invitation." },
          { status: 400 }
        );
      }

      const { error: inviteErr } = await admin.auth.admin.inviteUserByEmail(
        targetRow.email,
        {
          data: { full_name: targetRow.full_name },
          redirectTo: `${origin}/auth/callback?next=/reset-password`,
        }
      );

      if (inviteErr) {
        return NextResponse.json(
          { error: inviteErr.message },
          { status: 400 }
        );
      }

      return NextResponse.json({
        user: mapProfileRow(targetRow),
        message: `Invitation resent to ${targetRow.email}.`,
      });
    }

    // send_password_reset
    const { error: resetErr } = await auth.supabase.auth.resetPasswordForEmail(
      targetRow.email,
      { redirectTo: `${origin}/auth/callback?next=/reset-password` }
    );
    if (resetErr) {
      return NextResponse.json({ error: resetErr.message }, { status: 400 });
    }

    return NextResponse.json({
      user: mapProfileRow(targetRow),
      message: `Password reset email sent to ${targetRow.email}.`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update user." },
      { status: 500 }
    );
  }
}
