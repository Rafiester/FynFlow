-- =============================================================================
-- PM Cortex — Migration 0001: Core Auth Profiles & Shared Reporting Schema
-- =============================================================================

create extension if not exists pgcrypto;

-- Custom domain enums
do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_role') then
    create type public.app_role as enum (
      'administrator',
      'project_manager',
      'management_viewer'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'account_status') then
    create type public.account_status as enum (
      'invited',
      'active',
      'deactivated'
    );
  end if;
end
$$;

-- Trigger function to maintain server-authoritative updated_at timestamps
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- User Profiles (authoritative application role & active account status)
-- -----------------------------------------------------------------------------
create table if not exists public.user_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text not null,
  role public.app_role not null default 'management_viewer',
  status public.account_status not null default 'invited',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_user_profiles_updated_at on public.user_profiles;
create trigger trg_user_profiles_updated_at
  before update on public.user_profiles
  for each row execute function public.set_updated_at();

create index if not exists idx_user_profiles_role_status
  on public.user_profiles (role, status);

-- -----------------------------------------------------------------------------
-- Single Shared Workspace Settings & Concurrency Version
-- -----------------------------------------------------------------------------
create table if not exists public.workspace_settings (
  id text primary key default 'default',
  version integer not null default 1,
  last_synced_at timestamptz not null default timezone('utc', now()),
  settings jsonb not null,
  updated_by uuid references public.user_profiles (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_workspace_settings_updated_at on public.workspace_settings;
create trigger trg_workspace_settings_updated_at
  before update on public.workspace_settings
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Projects Master Data
-- -----------------------------------------------------------------------------
create table if not exists public.projects (
  id text primary key,
  code text not null,
  name text not null,
  department text not null default 'IT Department',
  status text not null default 'active',
  integration_mode text not null default 'standalone',
  klaarin_project_id integer,
  primary_source text not null default 'manual',
  sync_start_date date,
  last_updated_at timestamptz not null default timezone('utc', now()),
  is_archived boolean not null default false,
  in_master_timeline boolean not null default false,
  description text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at
  before update on public.projects
  for each row execute function public.set_updated_at();

create index if not exists idx_projects_klaarin_id
  on public.projects (klaarin_project_id)
  where klaarin_project_id is not null;

-- -----------------------------------------------------------------------------
-- Dynamic Reporting Status Master Data
-- -----------------------------------------------------------------------------
create table if not exists public.activity_statuses (
  id text primary key,
  name text not null unique,
  color_hex text not null,
  sort_order integer not null default 1,
  is_archived boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_activity_statuses_updated_at on public.activity_statuses;
create trigger trg_activity_statuses_updated_at
  before update on public.activity_statuses
  for each row execute function public.set_updated_at();

-- Seed default 5 reporting statuses idempotently
insert into public.activity_statuses (id, name, color_hex, sort_order, is_archived)
values
  ('status-not-started', 'Not Started', '#71717A', 1, false),
  ('status-on-progress', 'On Progress', '#2563EB', 2, false),
  ('status-staging', 'Staging', '#9333EA', 3, false),
  ('status-live', 'Live', '#15803D', 4, false),
  ('status-pending', 'Pending', '#DC2626', 5, false)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Klaarin Integrations & Mapping Rules
-- -----------------------------------------------------------------------------
create table if not exists public.project_integrations (
  id text primary key,
  project_id text not null references public.projects (id) on delete cascade,
  provider text not null default 'klaarin',
  klaarin_project_id integer,
  klaarin_project_name text,
  mode text not null default 'standalone',
  sync_start_date date,
  last_synced_at timestamptz,
  auto_sync boolean not null default false,
  default_activity_row_name text not null default 'Maintenance',
  connection_status text not null default 'standalone',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (project_id)
);

drop trigger if exists trg_project_integrations_updated_at on public.project_integrations;
create trigger trg_project_integrations_updated_at
  before update on public.project_integrations
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Master Timeline Rows
-- -----------------------------------------------------------------------------
create table if not exists public.timeline_rows (
  id text primary key,
  project_id text not null references public.projects (id) on delete cascade,
  name text not null,
  sort_order integer not null default 1,
  is_additional_request boolean not null default false,
  source text not null default 'manual',
  status_id text references public.activity_statuses (id) on delete set null,
  historical_status text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_timeline_rows_updated_at on public.timeline_rows;
create trigger trg_timeline_rows_updated_at
  before update on public.timeline_rows
  for each row execute function public.set_updated_at();

create index if not exists idx_timeline_rows_project_order
  on public.timeline_rows (project_id, sort_order);

-- -----------------------------------------------------------------------------
-- Historical Excel & Manual Timeline Entries
-- -----------------------------------------------------------------------------
create table if not exists public.timeline_entries (
  id text primary key,
  project_id text not null references public.projects (id) on delete cascade,
  row_id text not null references public.timeline_rows (id) on delete cascade,
  source text not null,
  klaarin_task_id text,
  linked_klaarin_task_id text,
  title text not null,
  year integer not null,
  month integer not null,
  week smallint not null check (week between 1 and 4),
  start_date date not null,
  end_date date not null,
  status text not null,
  is_planned boolean not null default false,
  assignee_id text,
  estimated_hours numeric(8, 2),
  actual_hours numeric(8, 2),
  is_additional_request boolean not null default false,
  notes text,
  excel_comment_type text,
  import_batch_id text,
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_timeline_entries_updated_at on public.timeline_entries;
create trigger trg_timeline_entries_updated_at
  before update on public.timeline_entries
  for each row execute function public.set_updated_at();

create index if not exists idx_timeline_entries_cell
  on public.timeline_entries (project_id, year, month, week);

-- -----------------------------------------------------------------------------
-- Synchronized Klaarin Tasks (Read-Only Source Records)
-- -----------------------------------------------------------------------------
create table if not exists public.klaarin_tasks (
  id text primary key,
  klaarin_task_id text not null unique,
  klaarin_project_id integer not null,
  project_id text not null references public.projects (id) on delete cascade,
  row_id text references public.timeline_rows (id) on delete set null,
  title text not null,
  assignee_id text,
  status text not null,
  start_date text not null default '',
  deadline text not null default '',
  estimated_hours numeric(8, 2),
  actual_hours numeric(8, 2),
  task_url text not null default '',
  tags text[] not null default '{}',
  category text not null default '',
  timeline_id text,
  is_additional_request boolean not null default false,
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_klaarin_tasks_updated_at on public.klaarin_tasks;
create trigger trg_klaarin_tasks_updated_at
  before update on public.klaarin_tasks
  for each row execute function public.set_updated_at();

create index if not exists idx_klaarin_tasks_project
  on public.klaarin_tasks (project_id, klaarin_task_id);

-- -----------------------------------------------------------------------------
-- Deterministic Task Mapping Rules
-- -----------------------------------------------------------------------------
create table if not exists public.task_mappings (
  id text primary key,
  project_id text not null references public.projects (id) on delete cascade,
  rule_type text not null,
  match_value text not null,
  target_row_id text not null references public.timeline_rows (id) on delete cascade,
  target_row_name text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_task_mappings_updated_at on public.task_mappings;
create trigger trg_task_mappings_updated_at
  before update on public.task_mappings
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Team Members & Time Entries
-- -----------------------------------------------------------------------------
create table if not exists public.team_members (
  id text primary key,
  name text not null,
  role text not null,
  department text not null,
  daily_capacity_hours numeric(5, 2),
  active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.time_entries (
  id text primary key,
  klaarin_task_id text,
  entry_id text,
  team_member_id text not null references public.team_members (id) on delete cascade,
  project_id text not null references public.projects (id) on delete cascade,
  date date not null,
  hours numeric(6, 2) not null,
  source text not null default 'klaarin',
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_time_entries_member_date
  on public.time_entries (team_member_id, date);

-- -----------------------------------------------------------------------------
-- Manual Cell Overrides & Rich Text Comments (Strictly Isolated from Sync)
-- -----------------------------------------------------------------------------
create table if not exists public.manual_overrides (
  id text not null,
  cell_key text primary key,
  project_id text not null references public.projects (id) on delete cascade,
  row_id text not null references public.timeline_rows (id) on delete cascade,
  year integer not null,
  month integer not null,
  week smallint not null check (week between 1 and 4),
  overridden_count integer,
  reason text not null default '',
  manual_comment text not null default '',
  comment_json jsonb,
  comment_html text,
  has_comment_override boolean not null default false,
  comment_source_snapshot text,
  is_locked boolean not null default false,
  version integer not null default 1,
  updated_by text not null default '',
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_manual_overrides_updated_at on public.manual_overrides;
create trigger trg_manual_overrides_updated_at
  before update on public.manual_overrides
  for each row execute function public.set_updated_at();

create index if not exists idx_manual_overrides_bucket
  on public.manual_overrides (project_id, year, month, week);

-- -----------------------------------------------------------------------------
-- Excel Import Batches, Sync Logs & Audit Logs
-- -----------------------------------------------------------------------------
create table if not exists public.import_batches (
  id text primary key,
  file_name text not null,
  imported_at timestamptz not null default timezone('utc', now()),
  imported_by text not null,
  row_count integer not null default 0,
  comment_format_support text[] not null default '{"note","threaded"}',
  status text not null default 'baseline_loaded'
);

create table if not exists public.sync_logs (
  id text primary key,
  project_id text,
  project_name text not null,
  timestamp timestamptz not null default timezone('utc', now()),
  trigger text not null,
  job_name text not null,
  status text not null,
  tasks_processed integer not null default 0,
  new_tasks integer not null default 0,
  updated_tasks integer not null default 0,
  unchanged_tasks integer not null default 0,
  overrides_preserved integer not null default 0,
  error_details text,
  message text not null
);

create table if not exists public.audit_logs (
  id text primary key default concat('aud-', gen_random_uuid()::text),
  timestamp timestamptz not null default timezone('utc', now()),
  actor text not null,
  actor_user_id uuid references public.user_profiles (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  cell_key text,
  project_id text,
  summary text not null
);

create index if not exists idx_audit_logs_timestamp
  on public.audit_logs (timestamp desc);
