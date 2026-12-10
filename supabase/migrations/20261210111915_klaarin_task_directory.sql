-- Phase 3 operational records stay outside the existing reporting dataset.
create table public.klaarin_task_project_links (
  workspace_id text not null,
  external_project_id bigint not null check (external_project_id > 0),
  project_id text not null references public.projects(id) on delete cascade,
  external_project_name text not null,
  approved_by uuid not null,
  approved_at timestamptz not null default now(),
  primary key (workspace_id, external_project_id),
  unique (workspace_id, external_project_id, project_id),
  unique (project_id)
);

create table public.klaarin_task_directory (
  workspace_id text not null,
  external_task_id bigint not null check (external_task_id > 0),
  external_project_id bigint not null,
  project_id text not null,
  payload jsonb check (jsonb_typeof(payload) = 'object'),
  external_updated_at timestamptz not null,
  last_synced_at timestamptz not null,
  primary key (workspace_id, external_task_id),
  foreign key (workspace_id, external_project_id, project_id)
    references public.klaarin_task_project_links (workspace_id, external_project_id, project_id) on delete cascade
);
create index klaarin_task_directory_project
  on public.klaarin_task_directory (workspace_id, external_project_id, project_id);
create index klaarin_task_directory_recent
  on public.klaarin_task_directory (workspace_id, last_synced_at desc, external_task_id)
  where payload is not null;

create table public.klaarin_task_sync_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  project_id text not null,
  external_project_id bigint not null,
  grant_id uuid not null,
  requested_by uuid not null,
  deadline_from date,
  deadline_to date,
  started_at timestamptz not null default now(),
  lease_until timestamptz not null default now() + interval '90 seconds',
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  stage text not null default 'connecting'
    check (stage in ('connecting', 'retrieving', 'processing', 'saving', 'finished')),
  pages integer not null default 0,
  retrieved integer not null default 0,
  inserted integer not null default 0,
  updated integer not null default 0,
  unchanged integer not null default 0,
  unavailable integer not null default 0,
  error text,
  check (deadline_from <= deadline_to)
);
create unique index klaarin_task_sync_one_active on public.klaarin_task_sync_runs (workspace_id)
  where status = 'running';
create index klaarin_task_sync_recent on public.klaarin_task_sync_runs (workspace_id, started_at desc);
create index klaarin_task_sync_success on public.klaarin_task_sync_runs (workspace_id, finished_at desc)
  where status = 'succeeded';

alter table public.klaarin_task_project_links enable row level security;
alter table public.klaarin_task_directory enable row level security;
alter table public.klaarin_task_sync_runs enable row level security;
revoke all on public.klaarin_task_project_links, public.klaarin_task_directory, public.klaarin_task_sync_runs
  from public, anon, authenticated, service_role;
grant select, insert on public.klaarin_task_project_links to service_role;
grant select, insert, update (external_project_id, project_id, payload, external_updated_at, last_synced_at)
  on public.klaarin_task_directory to service_role;
grant select, insert, update (status, stage, finished_at, pages, retrieved, inserted, updated, unchanged, unavailable, error)
  on public.klaarin_task_sync_runs to service_role;

create function public.finish_klaarin_task_sync(p_workspace text, p_run uuid, p_tasks jsonb)
returns public.klaarin_task_sync_runs
language plpgsql security invoker set search_path = ''
as $$
declare
  current_run public.klaarin_task_sync_runs;
  inserted_count integer;
  updated_count integer;
  unchanged_count integer;
  unavailable_count integer;
begin
  select * into strict current_run from public.klaarin_task_sync_runs
  where id = p_run and workspace_id = p_workspace and status = 'running'
    and lease_until > clock_timestamp() and stage = 'saving' and pages > 0 for update;

  -- Validate the approvals again in the same transaction that persists the tasks.
  perform 1 from public.klaarin_task_project_links l
    join public.projects p on p.id = l.project_id
    where l.workspace_id = p_workspace and l.project_id = current_run.project_id
      and l.external_project_id = current_run.external_project_id and not p.is_archived
    for share of p;
  if not found then raise exception 'task_mapping' using errcode = 'P0001'; end if;
  perform 1 from public.klaarin_mcp_connection
    where workspace_id = 'default' and grant_id = current_run.grant_id and expires_at > clock_timestamp()
    for share;
  if not found then raise exception 'task_access' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_tasks) is distinct from 'array' or jsonb_array_length(p_tasks) > current_run.retrieved then
    raise exception 'task_storage' using errcode = 'P0001';
  end if;

  with incoming as (
    select * from jsonb_to_recordset(p_tasks)
      as task(id bigint, updated_at timestamptz, payload jsonb)
  ), classified as (
    select t.*, d.external_updated_at as previous_updated_at, case
      when t.payload is null and d.payload is not null then 'unavailable'
      when t.payload is null and t.updated_at > d.external_updated_at then 'privacy_refresh'
      when t.payload is null then 'excluded'
      when d.external_task_id is null then 'inserted'
      when t.updated_at < d.external_updated_at then 'unchanged'
      when d.payload is null and t.updated_at = d.external_updated_at then 'unchanged'
      when t.payload is distinct from d.payload or t.updated_at <> d.external_updated_at
        or d.external_project_id <> current_run.external_project_id then 'updated'
      else 'unchanged'
    end as change
    from incoming t left join public.klaarin_task_directory d
      on d.workspace_id = p_workspace and d.external_task_id = t.id
  ), written as (
    insert into public.klaarin_task_directory (
      workspace_id, external_task_id, external_project_id, project_id, payload, external_updated_at, last_synced_at
    )
    select p_workspace, id, current_run.external_project_id, current_run.project_id, payload,
      case when change = 'unavailable' then greatest(updated_at, previous_updated_at)
        else updated_at end, clock_timestamp()
    from classified where change in ('inserted', 'updated', 'unavailable', 'privacy_refresh')
    on conflict (workspace_id, external_task_id) do update set
      external_project_id = excluded.external_project_id, project_id = excluded.project_id,
      payload = excluded.payload, external_updated_at = excluded.external_updated_at,
      last_synced_at = excluded.last_synced_at
    returning external_task_id
  )
  select count(*) filter (where c.change = 'inserted' and w.external_task_id is not null),
    count(*) filter (where c.change = 'updated' and w.external_task_id is not null),
    count(*) filter (where c.change = 'unchanged'),
    count(*) filter (where c.change = 'unavailable' and w.external_task_id is not null)
    into inserted_count, updated_count, unchanged_count, unavailable_count
  from classified c left join written w on w.external_task_id = c.id;

  update public.klaarin_task_sync_runs
  set status = 'succeeded', stage = 'finished', finished_at = clock_timestamp(),
    inserted = inserted_count, updated = updated_count, unchanged = unchanged_count, unavailable = unavailable_count
  where id = p_run returning * into strict current_run;
  return current_run;
end;
$$;
revoke all on function public.finish_klaarin_task_sync(text, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.finish_klaarin_task_sync(text, uuid, jsonb) to service_role;

create function public.read_klaarin_task_directory(
  p_workspace text, p_project text, p_search text, p_status text, p_assignee text, p_offset integer
) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with visible as (
    select d.external_task_id, d.project_id, d.payload, d.last_synced_at
    from public.klaarin_task_directory d
    join public.projects p on p.id = d.project_id and not p.is_archived
    where d.workspace_id = p_workspace and d.payload is not null
  ), scoped as (
    select * from visible where p_project is null or project_id = p_project
  ), filtered as (
    select * from scoped
    where (p_status is null or payload->>'status' = p_status)
      and (p_assignee is null or payload#>>'{assignee,id}' = p_assignee)
      and strpos(lower(payload->>'name'), lower(p_search)) > 0
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(t) order by t.last_synced_at desc, t.external_task_id)
      from (select * from filtered order by last_synced_at desc, external_task_id offset p_offset limit 25) t), '[]'::jsonb),
    'total', (select count(*) from visible),
    'count', (select count(*) from filtered),
    'statuses', coalesce((select jsonb_agg(status order by status)
      from (select distinct payload->>'status' as status from scoped) s), '[]'::jsonb),
    'assignees', coalesce((select jsonb_agg(to_jsonb(a) order by a.name, a.id) from (
      select distinct on (payload#>>'{assignee,id}') payload#>>'{assignee,id}' as id,
        payload#>>'{assignee,displayName}' as name
      from scoped where payload#>>'{assignee,id}' is not null
      order by payload#>>'{assignee,id}', last_synced_at desc, external_task_id
    ) a), '[]'::jsonb)
  );
$$;
revoke all on function public.read_klaarin_task_directory(text, text, text, text, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.read_klaarin_task_directory(text, text, text, text, text, integer) to service_role;
