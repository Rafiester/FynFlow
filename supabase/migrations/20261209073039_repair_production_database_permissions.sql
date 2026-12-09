-- Admin routes list profiles and upsert invite profiles by id. Auth itself still
-- uses the Supabase Auth API. The timeline deletion RPCs also read the profile.
grant select (id, email, full_name, role, status, created_at, updated_at),
      insert (id, email, full_name, role, status),
      update (id, email, full_name, role, status)
on public.user_profiles to service_role;

-- The reviewed Excel RPCs upsert and remove source records. The reviewed
-- deletion RPCs also update import metadata and increment the workspace revision.
grant update (in_master_timeline) on public.projects to service_role;
grant update (group_id, excel_source, status_id, notes, notes_json, notes_html,
              notes_updated_at, notes_updated_by) on public.timeline_rows to service_role;
grant update (excel, import_batch_id), delete on public.timeline_entries to service_role;
grant update (details) on public.import_batches to service_role;
grant update (version, updated_by) on public.workspace_settings to service_role;
grant delete on public.timeline_rows to service_role;
grant select (id) on app_security.deleted_timeline_activities to service_role;

-- Production default ACLs include table operations outside RLS. Keep the
-- existing server lock privileges and remove those grants from client roles.
do $$
begin
  execute 'revoke truncate, references, trigger'
    || case when current_setting('server_version_num')::integer >= 170000
            then ', maintain' else '' end
    || ' on table public.user_profiles, public.workspace_settings, public.projects,
         public.activity_statuses, public.project_integrations, public.activity_groups,
         public.project_aliases, public.timeline_rows, public.timeline_entries,
         public.klaarin_tasks, public.task_mappings, public.team_members,
         public.time_entries, public.manual_overrides, public.import_batches,
         public.sync_logs, public.audit_logs from public, anon, authenticated';
end;
$$;

-- These tables are read by the client-facing reporting paths, but the
-- application does not authorize direct client writes to them.
revoke insert, update, delete on table
  public.user_profiles, public.klaarin_tasks, public.time_entries,
  public.team_members, public.import_batches
from public, anon, authenticated;

-- Workspace edits upsert reporting records and remove manual overrides.
-- Project hierarchy and timeline deletion use the reviewed server paths.
revoke delete on table
  public.projects, public.workspace_settings, public.activity_statuses,
  public.project_integrations, public.task_mappings, public.timeline_entries,
  public.sync_logs, public.audit_logs
from public, anon, authenticated;

-- Workspace saves still upsert reporting audit entries. Only server-side
-- User Management can create or change audit events about user accounts.
create policy audit_logs_client_insert_reporting
  on public.audit_logs as restrictive for insert to authenticated
  with check (lower(entity_type) <> 'user' and action !~* '^user_');

create policy audit_logs_client_update_reporting
  on public.audit_logs as restrictive for update to authenticated
  using (lower(entity_type) <> 'user' and action !~* '^user_')
  with check (lower(entity_type) <> 'user' and action !~* '^user_');
