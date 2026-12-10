export function usesSupabaseImportSnapshots() {
  const vercel = process.env.VERCEL === "1";
  const backend =
    process.env.WORKSPACE_SNAPSHOT_BACKEND ?? (vercel ? "supabase" : "filesystem");
  if (backend === "supabase") return true;
  if (backend === "filesystem" && !vercel) return false;
  throw Error(
    vercel
      ? "Set WORKSPACE_SNAPSHOT_BACKEND to supabase on Vercel."
      : "Set WORKSPACE_SNAPSHOT_BACKEND to filesystem or supabase.",
  );
}
