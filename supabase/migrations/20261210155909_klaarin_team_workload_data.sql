-- Phase 4A: Operational Klaarin team directory, actual time logs, native workload,
-- and persisted calendar capacity kept separate from the existing reporting baseline.

create table public.klaarin_teams (
  workspace_id text not null,
  external_team_id bigint not null check (external_team_id > 0),
  name text not null,
  parent_team_id bigint check (parent_team_id is null or parent_team_id > 0),
  is_selected boolean not null default false,
  external_created_at timestamptz,
  external_updated_at timestamptz,
  last_synced_at timestamptz not null default now(),
  primary key (workspace_id, external_team_id)
);

create index klaarin_teams_parent_idx
  on public.klaarin_teams (workspace_id, parent_team_id)
  where parent_team_id is not null;

create table public.klaarin_team_members (
  workspace_id text not null,
  external_user_id text not null,
  display_name text,
  workspace_role text,
  is_active boolean not null default true,
  last_synced_at timestamptz not null default now(),
  primary key (workspace_id, external_user_id)
);

create index klaarin_team_members_active_idx
  on public.klaarin_team_members (workspace_id, is_active, display_name);

create table public.klaarin_team_memberships (
  workspace_id text not null,
  external_team_id bigint not null,
  external_user_id text not null,
  team_role text,
  joined_at timestamptz,
  last_synced_at timestamptz not null default now(),
  primary key (workspace_id, external_team_id, external_user_id),
  foreign key (workspace_id, external_team_id)
    references public.klaarin_teams (workspace_id, external_team_id) on delete cascade,
  foreign key (workspace_id, external_user_id)
    references public.klaarin_team_members (workspace_id, external_user_id) on delete cascade
);

create index klaarin_team_memberships_user_idx
  on public.klaarin_team_memberships (workspace_id, external_user_id, external_team_id);

create table public.klaarin_time_entries (
  workspace_id text not null,
  external_entry_id bigint not null check (external_entry_id > 0),
  external_user_id text not null,
  external_task_id bigint not null check (external_task_id > 0),
  external_project_id bigint check (external_project_id is null or external_project_id > 0),
  project_id text references public.projects (id) on delete set null,
  start_at timestamptz not null,
  end_at timestamptz,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  is_running boolean not null default false,
  task_is_archived boolean not null default false,
  removed_at timestamptz,
  last_synced_at timestamptz not null default now(),
  primary key (workspace_id, external_entry_id)
);

create index klaarin_time_entries_user_start_idx
  on public.klaarin_time_entries (workspace_id, external_user_id, start_at desc)
  where removed_at is null;

create index klaarin_time_entries_project_start_idx
  on public.klaarin_time_entries (workspace_id, project_id, start_at desc)
  where project_id is not null and removed_at is null;

create index klaarin_time_entries_ext_project_idx
  on public.klaarin_time_entries (workspace_id, external_project_id, start_at desc)
  where external_project_id is not null and removed_at is null;

create table public.klaarin_workload_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  external_user_id text not null,
  display_name text,
  workspace_role text,
  period_mode text not null check (period_mode in ('daily', 'monthly')),
  period_from date not null,
  period_to date not null,
  team_filter text not null default '',
  external_project_id bigint not null default 0 check (external_project_id >= 0),
  task_count integer not null default 0 check (task_count >= 0),
  todo_count integer not null default 0 check (todo_count >= 0),
  in_progress_count integer not null default 0 check (in_progress_count >= 0),
  internal_review_count integer not null default 0 check (internal_review_count >= 0),
  client_review_count integer not null default 0 check (client_review_count >= 0),
  completed_count integer not null default 0 check (completed_count >= 0),
  todo_hours numeric(10, 2) not null default 0 check (todo_hours >= 0),
  in_progress_hours numeric(10, 2) not null default 0 check (in_progress_hours >= 0),
  internal_review_hours numeric(10, 2) not null default 0 check (internal_review_hours >= 0),
  client_review_hours numeric(10, 2) not null default 0 check (client_review_hours >= 0),
  completed_hours numeric(10, 2) not null default 0 check (completed_hours >= 0),
  active_hours numeric(10, 2) not null default 0 check (active_hours >= 0),
  remaining_hours numeric(10, 2) not null default 0 check (remaining_hours >= 0),
  total_capacity_hours numeric(10, 2) not null default 0 check (total_capacity_hours >= 0),
  utilization_percentage integer not null default 0 check (utilization_percentage >= 0),
  unavailable_reason text check (unavailable_reason in ('leave', 'holiday')),
  working_hours_per_day numeric(6, 2) not null default 0 check (working_hours_per_day >= 0),
  working_days_per_month integer not null default 0 check (working_days_per_month >= 0),
  total_monthly_hours numeric(10, 2) not null default 0 check (total_monthly_hours >= 0),
  time_data_available boolean not null default false,
  retrieved_at timestamptz not null default now(),
  check (period_from <= period_to)
);

create unique index klaarin_workload_snapshot_slice_uidx
  on public.klaarin_workload_snapshots (
    workspace_id, external_user_id, period_mode, period_from, period_to, team_filter, external_project_id
  );

create index klaarin_workload_snapshots_recent_idx
  on public.klaarin_workload_snapshots (workspace_id, period_from desc, period_to desc, retrieved_at desc);

create table public.klaarin_calendar_holidays (
  workspace_id text not null,
  holiday_date date not null,
  name text not null,
  external_holiday_id text,
  source text not null default 'klaarin',
  last_synced_at timestamptz not null default now(),
  primary key (workspace_id, holiday_date, name)
);

create index klaarin_calendar_holidays_date_idx
  on public.klaarin_calendar_holidays (workspace_id, holiday_date);

create table public.klaarin_workload_sync_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  sync_kind text not null check (sync_kind in ('teams', 'time_logs', 'workload', 'calendar')),
  grant_id uuid not null,
  requested_by uuid not null,
  team_ids bigint[] not null default '{}',
  period_from date,
  period_to date,
  started_at timestamptz not null default now(),
  lease_until timestamptz not null default now() + interval '90 seconds',
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  stage text not null default 'connecting'
    check (stage in ('connecting', 'retrieving', 'processing', 'saving', 'finished')),
  pages integer not null default 0,
  retrieved integer not null default 0,
  processed integer not null default 0,
  details jsonb check (details is null or jsonb_typeof(details) = 'object'),
  error text,
  check (period_from is null or period_to is null or period_from <= period_to)
);

create unique index klaarin_workload_sync_one_active_uidx
  on public.klaarin_workload_sync_runs (workspace_id, sync_kind)
  where status = 'running';

create index klaarin_workload_sync_recent_idx
  on public.klaarin_workload_sync_runs (workspace_id, started_at desc);

alter table public.klaarin_teams enable row level security;
alter table public.klaarin_team_members enable row level security;
alter table public.klaarin_team_memberships enable row level security;
alter table public.klaarin_time_entries enable row level security;
alter table public.klaarin_workload_snapshots enable row level security;
alter table public.klaarin_calendar_holidays enable row level security;
alter table public.klaarin_workload_sync_runs enable row level security;

revoke all on
  public.klaarin_teams,
  public.klaarin_team_members,
  public.klaarin_team_memberships,
  public.klaarin_time_entries,
  public.klaarin_workload_snapshots,
  public.klaarin_calendar_holidays,
  public.klaarin_workload_sync_runs
  from public, anon, authenticated, service_role;

grant select, insert, update, delete on
  public.klaarin_teams,
  public.klaarin_team_members,
  public.klaarin_team_memberships,
  public.klaarin_calendar_holidays
  to service_role;

grant select, insert, update on
  public.klaarin_time_entries,
  public.klaarin_workload_snapshots
  to service_role;

grant select, insert, update (status, stage, finished_at, pages, retrieved, processed, details, error, lease_until)
  on public.klaarin_workload_sync_runs
  to service_role;
