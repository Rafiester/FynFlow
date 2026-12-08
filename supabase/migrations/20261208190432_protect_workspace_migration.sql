-- One transaction. A conflicting saved value aborts every insert, including settings.
create function public.migrate_workspace_snapshot(actor uuid, records jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  tbl text; pk text; cols text; template jsonb; affected integer; conflict boolean;
  counts jsonb := '{}';
begin
  perform 1 from public.user_profiles where id=actor and status='active' and role='administrator' for share;
  if not found then raise insufficient_privilege; end if;
  foreach tbl in array array['projects','activity_statuses','team_members','project_integrations','activity_groups',
    'project_aliases','timeline_rows','import_batches','timeline_entries','klaarin_tasks','task_mappings',
    'time_entries','manual_overrides','sync_logs','audit_logs','workspace_settings']
  loop
    if jsonb_typeof(records->tbl) is distinct from 'array' then raise exception 'Missing collection %',tbl; end if;
    execute format('lock table public.%I in share row exclusive mode',tbl);
    template := records->tbl->0;
    if template is null then counts := counts || jsonb_build_object(tbl,0); continue; end if;
    pk := case tbl when 'manual_overrides' then 'cell_key' when 'project_aliases' then 'key' else 'id' end;
    select string_agg(format('%I',k),',' order by k) into cols from jsonb_object_keys(template) k;
    -- Use PostgreSQL column types for comparison (timestamps, arrays, numerics and jsonb).
    execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_recordset(null::public.%1$I,$1)
      on conflict (%3$I) do nothing',tbl,cols,pk) using records->tbl;
    get diagnostics affected = row_count;
    execute format('select exists (select 1 from
      (select %2$s from jsonb_populate_recordset(null::public.%1$I,$1)
       except all select %2$s from public.%1$I) differences)',tbl,cols)
      into conflict using records->tbl;
    if conflict then raise exception 'Conflicting values in %',tbl; end if;
    counts := counts || jsonb_build_object(tbl,affected);
  end loop;
  return counts;
end;
$$;
revoke all on function public.migrate_workspace_snapshot(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.migrate_workspace_snapshot(uuid,jsonb) to service_role;

-- Authenticated reads/deltas run under the caller's existing table privileges and RLS.
create function public.workspace_records_revision() returns text
language sql stable security invoker set search_path = '' as $$
  select md5(string_agg(collection || ':' || coalesce(signature,''), '|' order by collection))
  from (
    select 'workspace_settings' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.workspace_settings
    union all
    select 'projects' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.projects
    union all
    select 'activity_statuses' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.activity_statuses
    union all
    select 'project_integrations' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.project_integrations
    union all
    select 'activity_groups' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.activity_groups
    union all
    select 'project_aliases' as collection, md5(string_agg(key || ':' || xmin::text, '|' order by key)) as signature from public.project_aliases
    union all
    select 'timeline_rows' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.timeline_rows
    union all
    select 'import_batches' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.import_batches
    union all
    select 'timeline_entries' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.timeline_entries
    union all
    select 'klaarin_tasks' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.klaarin_tasks
    union all
    select 'task_mappings' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.task_mappings
    union all
    select 'team_members' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.team_members
    union all
    select 'time_entries' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.time_entries
    union all
    select 'manual_overrides' as collection, md5(string_agg(cell_key || ':' || xmin::text, '|' order by cell_key)) as signature from public.manual_overrides
    union all
    select 'sync_logs' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.sync_logs
    union all
    select 'audit_logs' as collection, md5(string_agg(id || ':' || xmin::text, '|' order by id)) as signature from public.audit_logs
  ) versions;
$$;
revoke all on function public.workspace_records_revision() from public,anon;
grant execute on function public.workspace_records_revision() to authenticated,service_role;

create function public.save_workspace_edits(expected text, changes jsonb, removed_overrides text[])
returns text language plpgsql security invoker set search_path = '' as $$
declare
  tbl text; row_data jsonb; pk text; cols text; vals text;
begin
  if app_security.can_edit_reporting() is not true then raise insufficient_privilege; end if;
  lock table public.projects, public.activity_statuses, public.timeline_rows, public.timeline_entries,
    public.manual_overrides, public.workspace_settings in share row exclusive mode;
  if public.workspace_records_revision() is distinct from expected then
    raise exception 'Workspace changed' using errcode='40001';
  end if;
  foreach tbl in array array['projects','activity_statuses','project_integrations','timeline_rows',
    'timeline_entries','task_mappings','manual_overrides','sync_logs','audit_logs','workspace_settings']
  loop
    pk := case tbl when 'manual_overrides' then 'cell_key' else 'id' end;
    for row_data in select value from jsonb_array_elements(changes->tbl) loop
      if tbl = 'timeline_entries' and row_data->>'source' = 'excel' then
        -- Ordinary edits can only link an existing source cell.
        update public.timeline_entries set linked_klaarin_task_id=row_data->>'linked_klaarin_task_id'
          where id=row_data->>'id' and source='excel';
        if not found then raise exception 'Source cell requires a confirmed Excel import'; end if;
        continue;
      end if;
      if tbl = 'timeline_entries' and exists(select 1 from public.timeline_entries where id=row_data->>'id' and source='excel') then
        raise exception 'Cannot replace an Excel cell';
      end if;
      select string_agg(format('%I',k),',' order by k),
        string_agg(format('%1$I=excluded.%1$I',k),',' order by k) filter(where k<>pk)
        into cols,vals from jsonb_object_keys(row_data) k;
      execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I,$1)
        on conflict (%3$I) do update set %4$s',tbl,cols,pk,vals) using row_data;
    end loop;
  end loop;
  delete from public.manual_overrides where cell_key = any(removed_overrides);
  return public.workspace_records_revision();
end;
$$;
revoke all on function public.save_workspace_edits(text,jsonb,text[]) from public,anon;
grant execute on function public.save_workspace_edits(text,jsonb,text[]) to authenticated;

-- Authenticated direct Data API writes follow the same ownership rule as the UI.
-- Reviewed imports/deletions already use server-only, role-checked RPCs.
create function app_security.protect_excel_source() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user <> 'authenticated' then return null; end if;
  if tg_table_name = 'timeline_entries' then
    if tg_op = 'UPDATE' and old.source = 'excel' and
      (to_jsonb(old) - array['linked_klaarin_task_id','updated_at']) =
      (to_jsonb(new) - array['linked_klaarin_task_id','updated_at']) then return null; end if;
    if (tg_op <> 'INSERT' and old.source = 'excel') or (tg_op <> 'DELETE' and new.source = 'excel') then
      raise exception 'Changing source cells requires a reviewed operation';
    end if;
  else
    if tg_op = 'UPDATE' and old.excel_source is not null and old.id = new.id and old.project_id = new.project_id
      and old.source = new.source and old.excel_source = new.excel_source then return null; end if;
    if (tg_op <> 'INSERT' and old.excel_source is not null) or (tg_op <> 'DELETE' and new.excel_source is not null) then
      raise exception 'Changing imported activity ownership requires a reviewed operation';
    end if;
  end if;
  return null;
end;
$$;
revoke all on function app_security.protect_excel_source() from public,anon,authenticated;
create trigger protect_excel_source after insert or update or delete on public.timeline_entries
for each row execute function app_security.protect_excel_source();
create trigger protect_excel_source after insert or update or delete on public.timeline_rows
for each row execute function app_security.protect_excel_source();
