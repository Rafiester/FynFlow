import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import { isValidUserRole } from "@/lib/auth/permissions";
import type {
  AccountStatus,
  AuthSessionContext,
  UserProfile,
  UserRole,
} from "@/types/domain";

function assertServerOnly() {
  if (typeof window !== "undefined") {
    throw new Error("Supabase server utilities cannot run in the browser.");
  }
}

export function getSupabaseSecretKey(): string | null {
  assertServerOnly();
  const key =
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  const trimmed = key.trim();
  if (!trimmed || trimmed.includes("replace_with")) return null;
  return trimmed;
}

export async function createSupabaseServerClient() {
  assertServerOnly();
  const status = getSupabaseBoundaryStatus();
  if (!status.configured) {
    throw new Error("Supabase is not configured.");
  }

  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Cookie writes from Server Components are safely refreshed by src/proxy.ts
          }
        },
      },
    }
  );
}

/**
 * Privileged Supabase Admin client using SUPABASE_SECRET_KEY.
 * Strictly server-only — never expose to browser bundles.
 */
export function createSupabaseAdminClient() {
  assertServerOnly();
  const status = getSupabaseBoundaryStatus();
  const secretKey = getSupabaseSecretKey();
  if (!status.configured || !secretKey) {
    throw new Error(
      "Supabase Admin client requires NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY."
    );
  }

  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

function mapRowToProfile(row: {
  id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
  created_at: string;
  updated_at: string;
}): UserProfile {
  const role: UserRole = isValidUserRole(row.role)
    ? row.role
    : "management_viewer";
  const status: AccountStatus =
    row.status === "active" ||
    row.status === "invited" ||
    row.status === "deactivated"
      ? row.status
      : "deactivated";

  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role,
    status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Authoritative server-side auth & profile lookup.
 * Never trusts client-editable user_metadata for role/status decisions.
 */
export async function getAuthenticatedUserContext(): Promise<AuthSessionContext> {
  assertServerOnly();
  const status = getSupabaseBoundaryStatus();
  if (!status.configured) {
    if (process.env.NODE_ENV === "production")
      throw Error("Production workspace requires Supabase configuration.");
    return {
      authenticated: false,
      supabaseConfigured: false,
      user: null,
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      authenticated: false,
      supabaseConfigured: true,
      user: null,
    };
  }

  // Query authoritative user_profiles table (enforced via RLS)
  const { data: profileRow, error: profileErr } = await supabase
    .from("user_profiles")
    .select("id, email, full_name, role, status, created_at, updated_at")
    .eq("id", user.id)
    .maybeSingle();

  if (profileErr || !profileRow) {
    return {
      authenticated: false,
      supabaseConfigured: true,
      user: null,
    };
  }

  const profile = mapRowToProfile(profileRow);

  // Promote first login from 'invited' -> 'active' if user completed invite activation
  if (profile.status === "invited") {
    const secretKey = getSupabaseSecretKey();
    if (secretKey) {
      const admin = createSupabaseAdminClient();
      const { data: activated } = await admin
        .from("user_profiles")
        .update({ status: "active" })
        .eq("id", profile.id)
        .eq("status", "invited")
        .select("id, email, full_name, role, status, created_at, updated_at")
        .maybeSingle();
      if (activated) {
        return {
          authenticated: true,
          supabaseConfigured: true,
          user: mapRowToProfile(activated),
        };
      }
    }
  }

  if (profile.status === "deactivated") {
    return {
      authenticated: false,
      supabaseConfigured: true,
      user: profile,
    };
  }

  return {
    authenticated: true,
    supabaseConfigured: true,
    user: profile,
  };
}

export async function requireActiveUser(
  allowedRoles?: UserRole[]
): Promise<
  | { ok: true; user: UserProfile; supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> }
  | { ok: false; status: number; error: string }
> {
  const boundary = getSupabaseBoundaryStatus();
  if (!boundary.configured) {
    return {
      ok: false,
      status: 503,
      error: "Supabase authentication is not configured.",
    };
  }

  const ctx = await getAuthenticatedUserContext();
  if (!ctx.authenticated || !ctx.user) {
    if (ctx.user?.status === "deactivated") {
      return { ok: false, status: 403, error: "Account is deactivated." };
    }
    return { ok: false, status: 401, error: "Authentication required." };
  }

  if (allowedRoles && !allowedRoles.includes(ctx.user.role)) {
    return { ok: false, status: 403, error: "Insufficient permissions." };
  }

  const supabase = await createSupabaseServerClient();
  return { ok: true, user: ctx.user, supabase };
}
