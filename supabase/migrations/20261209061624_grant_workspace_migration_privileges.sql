-- The invoker RPC checks and locks the active administrator's profile.
-- PostgreSQL requires UPDATE on at least one column for SELECT FOR SHARE.
grant select (id, role, status), update (updated_at)
  on public.user_profiles to service_role;

-- Supabase's existing table lock privileges cover SHARE ROW EXCLUSIVE.
-- The RPC also needs to insert records and compare the stored values.
-- Activity groups and project aliases have explicit grants in the import migration.
grant select, insert on table
  public.projects,
  public.activity_statuses,
  public.team_members,
  public.project_integrations,
  public.timeline_rows,
  public.import_batches,
  public.timeline_entries,
  public.klaarin_tasks,
  public.task_mappings,
  public.time_entries,
  public.manual_overrides,
  public.sync_logs,
  public.audit_logs,
  public.workspace_settings
to service_role;
