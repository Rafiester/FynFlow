create table app_security.deleted_timeline_activities (
  id text primary key,
  deleted_at timestamptz not null default now()
);
grant usage on schema app_security to service_role;
grant insert on app_security.deleted_timeline_activities to service_role;

-- A stale dataset save or sync cannot recreate a deleted ID. Explicit imports
-- can still create a new activity using the normal import review.
create function app_security.reject_deleted_timeline_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from app_security.deleted_timeline_activities where id = new.id) then
    raise exception 'This activity was deleted. Reload the workspace.' using errcode = '40001';
  end if;
  return new;
end;
$$;
revoke all on function app_security.reject_deleted_timeline_activity() from public;

create trigger reject_deleted_timeline_activity
before insert on public.timeline_rows
for each row execute function app_security.reject_deleted_timeline_activity();

create function public.delete_timeline_activities(actor uuid, expected text, activity_ids text[])
returns timestamptz language plpgsql security invoker set search_path = '' as $$
declare
  editor public.user_profiles;
  workspace_revision timestamptz;
begin
  select * into editor from public.user_profiles where id = actor and status = 'active' for share;
  if editor.role is null or editor.role not in ('administrator', 'project_manager') then
    raise insufficient_privilege;
  end if;
  lock table public.projects, public.activity_statuses, public.timeline_rows, public.timeline_entries,
    public.activity_groups, public.project_aliases, public.import_batches, public.manual_overrides,
    public.klaarin_tasks, public.time_entries, public.task_mappings in share row exclusive mode;

  if public.timeline_import_revision() is distinct from expected
    or coalesce(cardinality(activity_ids), 0) = 0
    or (select count(*) from public.timeline_rows where id = any(activity_ids)) <> cardinality(activity_ids)
    or exists (select 1 from public.klaarin_tasks where row_id = any(activity_ids))
    or exists (select 1 from public.manual_overrides where row_id = any(activity_ids))
    or exists (
      select 1 from public.timeline_entries as entry
      where entry.row_id = any(activity_ids)
        and (entry.source in ('klaarin', 'manual') or entry.klaarin_task_id is not null
          or entry.linked_klaarin_task_id is not null or entry.actual_hours > 0
          or exists (select 1 from public.time_entries where entry_id = entry.id))
    ) then
    raise exception 'Selection changed or contains protected data.' using errcode = '40001';
  end if;

  insert into app_security.deleted_timeline_activities(id)
    select unnest(activity_ids);
  insert into public.audit_logs(actor, actor_user_id, action, entity_type, entity_id, project_id, summary)
    select editor.full_name, actor, 'row_removed', 'row', id, project_id, 'Permanently removed activity: ' || name
    from public.timeline_rows where id = any(activity_ids);

  update public.import_batches as batch
    set details = jsonb_set(batch.details, '{mappings,activities}', (
      select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
      from jsonb_each_text(batch.details #> '{mappings,activities}')
      where value <> all(activity_ids)
    ))
    where exists (
      select 1 from jsonb_each_text(batch.details #> '{mappings,activities}')
      where value = any(activity_ids)
    );

  -- The existing foreign keys remove eligible timeline entries and routing rules.
  delete from public.timeline_rows where id = any(activity_ids);
  update public.workspace_settings set version = version + 1, updated_by = actor where id = 'default'
    returning updated_at into workspace_revision;
  return workspace_revision;
end;
$$;
revoke all on function public.delete_timeline_activities(uuid,text,text[]) from public, anon, authenticated;
grant execute on function public.delete_timeline_activities(uuid,text,text[]) to service_role;

-- Route user-initiated row deletion through the dependency checks.
revoke delete on public.timeline_rows from anon, authenticated;
