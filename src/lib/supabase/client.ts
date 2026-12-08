/**
 * Supabase public environment inspection (client-safe).
 *
 * Security notes:
 * - Only NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY may ever be read client-side.
 * - SUPABASE_SECRET_KEY and KLAARIN_API_TOKEN remain strictly server-only.
 */

export interface SupabaseBoundaryStatus {
  configured: boolean;
  mode: "demo_mock" | "supabase_ready";
  urlPresent: boolean;
  publishableKeyPresent: boolean;
}

export function isValidSupabasePublicConfig(
  url?: string,
  publishableKey?: string,
): boolean {
  if (!url || !publishableKey) return false;
  const trimmedUrl = url.trim();
  const trimmedKey = publishableKey.trim();
  if (!trimmedUrl || !trimmedKey) return false;
  if (
    trimmedUrl.includes("your-project-ref") ||
    trimmedKey.includes("replace_me")
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmedUrl);
    return (
      !parsed.username &&
      !parsed.password &&
      parsed.pathname === "/" &&
      !parsed.search &&
      !parsed.hash &&
      (parsed.protocol === "https:" ||
        (parsed.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)))
    );
  } catch {
    return false;
  }
}

export function getSupabaseBoundaryStatus(): SupabaseBoundaryStatus {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const configured = isValidSupabasePublicConfig(url, publishableKey);

  return {
    configured,
    mode: configured ? "supabase_ready" : "demo_mock",
    urlPresent: Boolean(url?.trim()),
    publishableKeyPresent: Boolean(publishableKey?.trim()),
  };
}
