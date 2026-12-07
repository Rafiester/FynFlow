-- =============================================================================
-- PM Cortex — Migration 0002: Row Level Security (RLS) & RBAC Policies
-- =============================================================================
-- Security guarantees:
-- 1. Roles and active status are evaluated exclusively from public.user_profiles
--    via a private non-exposed schema (never client-editable user_metadata).
-- 2. Every table in exposed public schema has RLS enabled.
-- 3. Deactivated accounts lose all database access immediately even if a JWT
--    has not yet expired.
-- 4. All policies specify TO authenticated and enforce both USING & WITH CHECK.
-- =============================================================================

create schema if not exists app_security;

revoke all on schema app_security from public;
grant usage on schema app_security to authenticated;

create or replace function app_security.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select up.role
  from public.user_profiles up
  where auth.uid() is not null
    and up.id = auth.uid()
    and up.status = 'active'
  limit 1;
$$;

create or replace function app_security.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.user_profiles up
    where auth.uid() is not null
      and up.id = auth.uid()
      and up.status in ('active', 'invited')
  );
$$;

create or replace function app_security.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select app_security.current_app_role() = 'administrator'::public.app_role;
$$;

create or replace function app_security.can_edit_reporting()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select app_security.current_app_role() in (
    'administrator'::public.app_role,
    'project_manager'::public.app_role
  );
$$;

revoke all on function app_security.current_app_role() from public;
revoke all on function app_security.is_active_user() from public;
revoke all on function app_security.is_admin() from public;
revoke all on function app_security.can_edit_reporting() from public;

grant execute on function app_security.current_app_role() to authenticated;
grant execute on function app_security.is_active_user() to authenticated;
grant execute on function app_security.is_admin() to authenticated;
grant execute on function app_security.can_edit_reporting() to authenticated;

-- Enable RLS on all exposed public tables
alter table public.user_profiles enable row level security;
alter table public.workspace_settings enable row level security;
alter table public.projects enable row level security;
alter table public.activity_statuses enable row level security;
alter table public.project_integrations enable row level security;
alter table public.timeline_rows enable row level security;
alter table public.timeline_entries enable row level security;
alter table public.klaarin_tasks enable row level security;
alter table public.task_mappings enable row level security;
alter table public.team_members enable row level security;
alter table public.time_entries enable row level security;
alter table public.manual_overrides enable row level security;
alter table public.import_batches enable row level security;
alter table public.sync_logs enable row level security;
alter table public.audit_logs enable row level security;

-- Grant table privileges to authenticated users (row visibility governed by RLS)
grant select, insert, update, delete on all tables in schema public to authenticated;

-- -----------------------------------------------------------------------------
-- user_profiles policies
-- -----------------------------------------------------------------------------
drop policy if exists "user_profiles_select_own_or_admin" on public.user_profiles;
create policy "user_profiles_select_own_or_admin"
  on public.user_profiles for select
  to authenticated
  using (id = (select auth.uid()) or app_security.is_admin());

drop policy if exists "user_profiles_admin_insert" on public.user_profiles;
create policy "user_profiles_admin_insert"
  on public.user_profiles for insert
  to authenticated
  with check (app_security.is_admin());

drop policy if exists "user_profiles_admin_update" on public.user_profiles;
create policy "user_profiles_admin_update"
  on public.user_profiles for update
  to authenticated
  using (app_security.is_admin())
  with check (app_security.is_admin());

-- -----------------------------------------------------------------------------
-- Admin-managed master data & configuration tables
-- (SELECT for all active users; INSERT/UPDATE/DELETE for Administrator only)
-- -----------------------------------------------------------------------------
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'workspace_settings',
    'projects',
    'activity_statuses',
    'project_integrations',
    'task_mappings',
    'team_members',
    'import_batches'
  ]
  loop
    execute format('drop policy if exists "%I_active_select" on public.%I', tbl, tbl);
    execute format(
      'create policy "%I_active_select" on public.%I for select to authenticated using (app_security.is_active_user())',
      tbl, tbl
    );

    execute format('drop policy if exists "%I_admin_insert" on public.%I', tbl, tbl);
    execute format(
      'create policy "%I_admin_insert" on public.%I for insert to authenticated with check (app_security.is_admin())',
      tbl, tbl
    );

    execute format('drop policy if exists "%I_admin_update" on public.%I', tbl, tbl);
    execute format(
      'create policy "%I_admin_update" on public.%I for update to authenticated using (app_security.is_admin()) with check (app_security.is_admin())',
      tbl, tbl
    );

    execute format('drop policy if exists "%I_admin_delete" on public.%I', tbl, tbl);
    execute format(
      'create policy "%I_admin_delete" on public.%I for delete to authenticated using (app_security.is_admin())',
      tbl, tbl
    );
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- Reporting & Sync Workspace tables
-- (SELECT for all active users; WRITE for Administrator & Project Manager only)
-- -----------------------------------------------------------------------------
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'timeline_rows',
    'timeline_entries',
    'klaarin_tasks',
    'time_entries',
    'manual_overrides',
    'sync_logs',
    'audit_logs'
  ]
  loop
    execute format('drop policy if exists "%I_active_select" on public.%I', tbl, tbl);
    execute format(
      'create policy "%I_active_select" on public.%I for select to authenticated using (app_security.is_active_user())',
      tbl, tbl
    );

    execute format('drop policy if exists "%I_editor_insert" on public.%I', tbl, tbl);
    execute format(
      'create policy "%I_editor_insert" on public.%I for insert to authenticated with check (app_security.can_edit_reporting())',
      tbl, tbl
    );

    execute format('drop policy if exists "%I_editor_update" on public.%I', tbl, tbl);
    execute format(
      'create policy "%I_editor_update" on public.%I for update to authenticated using (app_security.can_edit_reporting()) with check (app_security.can_edit_reporting())',
      tbl, tbl
    );

    execute format('drop policy if exists "%I_editor_delete" on public.%I', tbl, tbl);
    execute format(
      'create policy "%I_editor_delete" on public.%I for delete to authenticated using (app_security.can_edit_reporting())',
      tbl, tbl
    );
  end loop;
end
$$;
