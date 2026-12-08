export function getSupabaseSecretKey(): string | null {
  if (typeof window !== "undefined")
    throw Error("Supabase server key is server-only.");
  const key =
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  const trimmed = key.trim();
  if (!trimmed || /replace_(with|me)/.test(trimmed)) return null;
  return trimmed;
}
