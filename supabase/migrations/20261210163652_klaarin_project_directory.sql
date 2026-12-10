-- Phase 2B: Persistent Klaarin external project directory, independent project sync history,
-- and transactional unified project linking / registration / safe unlinking.

create table public.klaarin_project_directory (
  workspace_id text not null,
  external_project_id bigint not null check (external_project_id > 0),
  name text not null,
  status text,
  start_date date,
  deadline date,
  url text,
  external_created_at timestamptz,
  external_updated_at timestamptz,
  is_ignored boolean not null default false,
  ignored_at timestamptz,
  ignored_by uuid,
  is_unavailable boolean not null default false,
  unavailable_at timestamptz,
  last_synced_at timestamptz not null default now(),
  primary key (workspace_id, external_project_id)
);

create index klaarin_project_directory_lookup_idx
  on public.klaarin_project_directory (workspace_id, is_unavailable, is_ignored, name);

create table public.klaarin_project_sync_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  grant_id uuid not null,
  requested_by uuid not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  retrieved integer not null default 0 check (retrieved >= 0),
  inserted integer not null default 0 check (inserted >= 0),
  updated integer not null default 0 check (updated >= 0),
  marked_unavailable integer not null default 0 check (marked_unavailable >= 0),
  error text
);

create unique index klaarin_project_sync_one_active_uidx
  on public.klaarin_project_sync_runs (workspace_id)
  where status = 'running';

create index klaarin_project_sync_recent_idx
  on public.klaarin_project_sync_runs (workspace_id, started_at desc);

create index klaarin_project_sync_success_idx
  on public.klaarin_project_sync_runs (workspace_id, finished_at desc)
  where status = 'succeeded';

alter table public.klaarin_project_directory enable row level security;
alter table public.klaarin_project_sync_runs enable row level security;

revoke all on public.klaarin_project_directory, public.klaarin_project_sync_runs
  from public, anon, authenticated, service_role;

grant select, insert, update on public.klaarin_project_directory to service_role;
grant select, insert, update (status, finished_at, retrieved, inserted, updated, marked_unavailable, error)
  on public.klaarin_project_sync_runs to service_role;

-- Extend least-privilege server-side grants so Administrators can safely update,
-- unlink, remap, or register Klaarin projects while keeping Excel/Master Timeline safe.
grant update (external_project_name, approved_by, approved_at), delete
  on public.klaarin_task_project_links to service_role;
grant update (klaarin_project_id, integration_mode, last_updated_at)
  on public.projects to service_role;

create function public.approve_klaarin_project_link(
  p_workspace text,
  p_project_id text,
  p_external_project_id bigint,
  p_external_project_name text,
  p_actor uuid,
  p_expected_replace_external_id bigint default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_primary_source text;
  v_existing_ext bigint;
  v_removed_tasks integer := 0;
begin
  select p.primary_source
    into v_primary_source
  from public.projects p
  where p.id = p_project_id and not p.is_archived
  for share;

  if not found then
    raise exception 'task_mapping' using errcode = 'P0001';
  end if;

  select l.external_project_id
    into v_existing_ext
  from public.klaarin_task_project_links l
  where l.workspace_id = p_workspace and l.project_id = p_project_id
  for update;

  if found then
    if v_existing_ext = p_external_project_id then
      update public.klaarin_task_project_links
      set external_project_name = p_external_project_name,
          approved_by = p_actor,
          approved_at = clock_timestamp()
      where workspace_id = p_workspace
        and project_id = p_project_id
        and external_project_id = p_external_project_id;

      return jsonb_build_object('status', 'unchanged', 'removedTasks', 0);
    end if;

    if p_expected_replace_external_id is null or p_expected_replace_external_id <> v_existing_ext then
      raise exception 'task_mapping_conflict' using errcode = 'P0001';
    end if;

    select count(*)::integer
      into v_removed_tasks
    from public.klaarin_task_directory d
    where d.workspace_id = p_workspace
      and d.project_id = p_project_id
      and d.external_project_id = v_existing_ext;

    -- Removing only the link cascades that previous external project's task cache;
    -- Master Timeline / Excel rows remain untouched.
    delete from public.klaarin_task_project_links
    where workspace_id = p_workspace
      and project_id = p_project_id
      and external_project_id = v_existing_ext;

    update public.klaarin_time_entries
    set project_id = null
    where workspace_id = p_workspace
      and project_id = p_project_id
      and external_project_id = v_existing_ext;
  end if;

  begin
    insert into public.klaarin_task_project_links (
      workspace_id, external_project_id, project_id, external_project_name, approved_by, approved_at
    ) values (
      p_workspace, p_external_project_id, p_project_id, p_external_project_name, p_actor, clock_timestamp()
    );
  exception
    when unique_violation then
      raise exception 'task_mapping_conflict' using errcode = 'P0001';
  end;

  update public.klaarin_project_directory
  set is_ignored = false,
      ignored_at = null,
      ignored_by = null
  where workspace_id = p_workspace and external_project_id = p_external_project_id;

  update public.projects
  set klaarin_project_id = case when p_external_project_id <= 2147483647 then p_external_project_id::integer else null end,
      integration_mode = case when v_primary_source = 'klaarin' then 'klaarin_connected' else 'hybrid' end,
      last_updated_at = clock_timestamp()
  where id = p_project_id;

  update public.klaarin_time_entries
  set project_id = p_project_id
  where workspace_id = p_workspace
    and external_project_id = p_external_project_id
    and project_id is null;

  return jsonb_build_object(
    'status', case when v_existing_ext is null then 'linked' else 'remapped' end,
    'removedTasks', v_removed_tasks
  );
end;
$$;

revoke all on function public.approve_klaarin_project_link(text, text, bigint, text, uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.approve_klaarin_project_link(text, text, bigint, text, uuid, bigint)
  to service_role;

create function public.unlink_klaarin_project_link(
  p_workspace text,
  p_project_id text,
  p_external_project_id bigint
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_removed_tasks integer := 0;
begin
  perform 1
  from public.klaarin_task_project_links l
  where l.workspace_id = p_workspace
    and l.project_id = p_project_id
    and l.external_project_id = p_external_project_id
  for update;

  if not found then
    raise exception 'task_mapping' using errcode = 'P0001';
  end if;

  select count(*)::integer
    into v_removed_tasks
  from public.klaarin_task_directory d
  where d.workspace_id = p_workspace
    and d.project_id = p_project_id
    and d.external_project_id = p_external_project_id;

  delete from public.klaarin_task_project_links
  where workspace_id = p_workspace
    and project_id = p_project_id
    and external_project_id = p_external_project_id;

  update public.klaarin_time_entries
  set project_id = null
  where workspace_id = p_workspace
    and project_id = p_project_id
    and external_project_id = p_external_project_id;

  update public.projects
  set klaarin_project_id = null,
      integration_mode = 'standalone',
      last_updated_at = clock_timestamp()
  where id = p_project_id;

  return jsonb_build_object('status', 'unlinked', 'removedTasks', v_removed_tasks);
end;
$$;

revoke all on function public.unlink_klaarin_project_link(text, text, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.unlink_klaarin_project_link(text, text, bigint)
  to service_role;

create function public.register_klaarin_project(
  p_workspace text,
  p_project_id text,
  p_code text,
  p_name text,
  p_status text,
  p_external_project_id bigint,
  p_external_project_name text,
  p_in_master_timeline boolean,
  p_actor uuid
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1
  from public.klaarin_project_directory d
  where d.workspace_id = p_workspace
    and d.external_project_id = p_external_project_id
  for share;

  if not found then
    raise exception 'task_mapping' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.klaarin_task_project_links l
    where l.workspace_id = p_workspace and l.external_project_id = p_external_project_id
  ) then
    raise exception 'task_mapping_conflict' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.projects p
    where lower(trim(p.name)) = lower(trim(p_name))
  ) then
    raise exception 'project_name_conflict' using errcode = 'P0001';
  end if;

  insert into public.projects (
    id, code, name, department, status, integration_mode, klaarin_project_id,
    primary_source, is_archived, in_master_timeline, last_updated_at
  ) values (
    p_project_id,
    p_code,
    trim(p_name),
    'IT Department',
    p_status,
    'klaarin_connected',
    case when p_external_project_id <= 2147483647 then p_external_project_id::integer else null end,
    'klaarin',
    false,
    coalesce(p_in_master_timeline, false),
    clock_timestamp()
  );

  insert into public.klaarin_task_project_links (
    workspace_id, external_project_id, project_id, external_project_name, approved_by, approved_at
  ) values (
    p_workspace, p_external_project_id, p_project_id, p_external_project_name, p_actor, clock_timestamp()
  );

  update public.klaarin_project_directory
  set is_ignored = false,
      ignored_at = null,
      ignored_by = null
  where workspace_id = p_workspace and external_project_id = p_external_project_id;

  update public.klaarin_time_entries
  set project_id = p_project_id
  where workspace_id = p_workspace
    and external_project_id = p_external_project_id
    and project_id is null;

  return jsonb_build_object('status', 'registered', 'projectId', p_project_id);
end;
$$;

revoke all on function public.register_klaarin_project(text, text, text, text, text, bigint, text, boolean, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.register_klaarin_project(text, text, text, text, text, bigint, text, boolean, uuid)
  to service_role;
