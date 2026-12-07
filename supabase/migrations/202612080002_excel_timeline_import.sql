create table public.activity_groups (
  id text primary key,
  project_id text not null references public.projects on delete cascade,
  name text not null,
  sort_order integer not null,
  unique (project_id, id)
);
create table public.project_aliases (
  key text primary key,
  label text not null,
  project_id text not null references public.projects on delete cascade
);
create index project_aliases_project_idx on public.project_aliases(project_id);
alter table public.projects add column import_order integer;
alter table public.timeline_rows add column excel_source jsonb, add column group_id text,
  add foreign key (project_id, group_id) references public.activity_groups(project_id,id);
create index timeline_rows_group_idx on public.timeline_rows(project_id,group_id);
alter table public.timeline_entries add column excel jsonb;
create unique index timeline_entries_excel_period on public.timeline_entries(row_id,year,month,week) where excel is not null;
alter table public.import_batches add column details jsonb;

alter table public.activity_groups enable row level security;
alter table public.project_aliases enable row level security;
grant select on public.activity_groups, public.project_aliases to authenticated;
grant select,insert,update,delete on public.activity_groups, public.project_aliases to service_role;
create policy active_group_read on public.activity_groups for select to authenticated using ((select app_security.is_active_user()));
create policy active_alias_read on public.project_aliases for select to authenticated using ((select app_security.is_active_user()));

-- Compare the reviewed snapshot with live row versions under a short write lock.
-- Includes ordinary edits by other workspace routes, even when they did not bump settings.
create function public.timeline_import_revision() returns text
language sql stable security invoker set search_path = '' as $$
  select md5(coalesce(string_agg(t || ':' || id || ':' || v, '|' order by t,id), '')) from (
    select 'p' t,id,xmin::text v from public.projects union all
    select 's',id,xmin::text from public.activity_statuses union all
    select 'r',id,xmin::text from public.timeline_rows union all
    select 'e',id,xmin::text from public.timeline_entries union all
    select 'g',id,xmin::text from public.activity_groups union all
    select 'a',key,xmin::text from public.project_aliases union all
    select 'b',id,xmin::text from public.import_batches union all
    select 'o',cell_key,xmin::text from public.manual_overrides
  ) versions;
$$;
revoke all on function public.timeline_import_revision() from public,anon,authenticated;
grant execute on function public.timeline_import_revision() to service_role;

-- Only the server can submit a delta, after reparsing the original bytes.
create function public.apply_timeline_import(actor uuid, expected text, delta jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  editor public.app_role;
  assignment jsonb;
begin
  select role into editor from public.user_profiles where id=actor and status='active' for share;
  if editor is null or editor not in ('administrator','project_manager') then
    raise insufficient_privilege;
  end if;
  if editor <> 'administrator' and
    (jsonb_array_length(delta->'projects')>0 or jsonb_array_length(delta->'statuses')>0 or jsonb_array_length(delta->'aliases')>0) then
    raise insufficient_privilege;
  end if;
  lock table public.projects, public.activity_statuses, public.timeline_rows, public.timeline_entries,
    public.activity_groups, public.project_aliases, public.import_batches, public.manual_overrides in share row exclusive mode;
  if public.timeline_import_revision() is distinct from expected then
    raise exception 'Workspace changed. Review the workbook again.' using errcode='40001';
  end if;

  insert into public.projects(id,code,name,primary_source,in_master_timeline,import_order)
    select id,code,name,'excel',in_master_timeline,import_order from jsonb_to_recordset(delta->'projects')
      as p(id text,code text,name text,in_master_timeline boolean,import_order integer)
    on conflict(id) do update set in_master_timeline=excluded.in_master_timeline;
  for assignment in select value from jsonb_array_elements(delta->'aliases') loop
    delete from public.project_aliases where project_id=assignment->>'project_id';
    insert into public.project_aliases(project_id,key,label)
      select assignment->>'project_id',key,label from jsonb_to_recordset(assignment->'aliases') as a(key text,label text);
  end loop;
  insert into public.activity_statuses(id,name,color_hex,sort_order)
    select id,name,color_hex,sort_order from jsonb_to_recordset(delta->'statuses') as s(id text,name text,color_hex text,sort_order int);
  insert into public.activity_groups(id,project_id,name,sort_order)
    select id,project_id,name,sort_order from jsonb_to_recordset(delta->'groups') as g(id text,project_id text,name text,sort_order int);
  insert into public.timeline_rows(id,project_id,name,sort_order,source,is_additional_request,status_id,group_id,excel_source,notes,notes_json,notes_html,notes_updated_at,notes_updated_by)
    select id,project_id,name,sort_order,source,is_additional_request,status_id,group_id,excel_source,notes,notes_json,notes_html,notes_updated_at,notes_updated_by
    from jsonb_to_recordset(delta->'rows') as r(id text,project_id text,name text,sort_order int,source text,is_additional_request boolean,status_id text,group_id text,excel_source jsonb,notes text,notes_json jsonb,notes_html text,notes_updated_at timestamptz,notes_updated_by text)
    on conflict(id) do update set group_id=excluded.group_id,excel_source=excluded.excel_source,status_id=excluded.status_id,
      notes=excluded.notes,notes_json=excluded.notes_json,notes_html=excluded.notes_html,notes_updated_at=excluded.notes_updated_at,notes_updated_by=excluded.notes_updated_by;
  delete from public.timeline_entries where source='excel' and excel is not null and linked_klaarin_task_id is null and klaarin_task_id is null
    and id in (select jsonb_array_elements_text(delta->'remove'));
  insert into public.timeline_entries(id,project_id,row_id,title,year,month,week,start_date,end_date,is_additional_request,excel,import_batch_id,source,status)
    select id,project_id,row_id,title,year,month,week,start_date,end_date,is_additional_request,excel,import_batch_id,'excel','active'
    from jsonb_to_recordset(delta->'entries') as e(id text,project_id text,row_id text,title text,year int,month int,week int,start_date date,end_date date,is_additional_request boolean,excel jsonb,import_batch_id text)
    on conflict(id) do update set excel=excluded.excel,import_batch_id=excluded.import_batch_id where timeline_entries.source='excel';
  if delta ? 'batch' then
    insert into public.import_batches(id,file_name,imported_by,row_count,details)
      select id,file_name,actor::text,row_count,details from jsonb_to_record(delta->'batch') as b(id text,file_name text,row_count int,details jsonb);
  end if;
  update public.workspace_settings set version=version+1,updated_by=actor where id='default';
end;
$$;
revoke all on function public.apply_timeline_import(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_timeline_import(uuid,text,jsonb) to service_role;
