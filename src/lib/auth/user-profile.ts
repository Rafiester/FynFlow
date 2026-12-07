import type { UserProfile } from "@/types/domain";
import { getRoleDisplayLabel } from "@/lib/auth/permissions";

const PLACEHOLDER_NAMES = new Set([
  "your name",
  "replace_me",
  "replace me",
  "user name",
]);

function normalizeDisplayName(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  if (PLACEHOLDER_NAMES.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

/**
 * Shared display-name resolver used by both the Dashboard greeting and
 * the sidebar account component.
 *
 * Resolution order:
 * 1. Authenticated user profile (`user.fullName`) from Supabase Auth.
 * 2. Configured local environment variable (`NEXT_PUBLIC_LOCAL_USER_NAME`) for
 *    unauthenticated local demonstration mode (kept in gitignored `.env.local`).
 * 3. `null` when neither is configured.
 */
export function resolveUserDisplayName(
  user: UserProfile | null
): string | null {
  const profileName = normalizeDisplayName(user?.fullName);
  if (profileName) return profileName;

  const envLocalName = normalizeDisplayName(
    process.env.NEXT_PUBLIC_LOCAL_USER_NAME
  );
  if (envLocalName) return envLocalName;

  return null;
}

export function getUserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "PM";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

export function resolveSidebarAccountSummary(user: UserProfile | null): {
  displayName: string;
  roleLabel: string;
  initials: string;
} {
  const resolved = resolveUserDisplayName(user);
  const displayName = resolved ?? "Local Workspace";
  return {
    displayName,
    roleLabel: user ? getRoleDisplayLabel(user.role) : "Local Dev Mode",
    initials: resolved ? getUserInitials(resolved) : "LW",
  };
}
