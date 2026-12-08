-- Extend transactional Master Timeline deletion to support removing projects
-- from Master Timeline (preserving project master data, aliases, and Settings),
-- deleting whole activity groups, and deleting individual activities atomically.

create function public.delete_timeline_hierarchy(
  actor uuid,
  expected text,
  project_ids text[],
  group_ids text[],
  activity_ids text[]
)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  editor public.user_profiles;
  workspace_revision timestamptz;
  p_ids text[];
  g_ids text[];
  a_ids text[];
begin
  select * into editor from public.user_profiles where id = actor and status = 'active' for share;
  if editor.role is null or editor.role not in ('administrator', 'project_manager') then
    raise insufficient_privilege;
  end if;

  p_ids := array(select distinct x from unnest(coalesce(project_ids, '{}'::text[])) as x);
  g_ids := array(select distinct x from unnest(coalesce(group_ids, '{}'::text[])) as x);
  a_ids := array(select distinct x from unnest(coalesce(activity_ids, '{}'::text[])) as x);

  if coalesce(cardinality(p_ids), 0) + coalesce(cardinality(g_ids), 0) + coalesce(cardinality(a_ids), 0) = 0 then
    raise exception 'Select at least one project, group, or activity to delete.' using errcode = '40001';
  end if;

  lock table public.projects, public.activity_statuses, public.timeline_rows, public.timeline_entries,
    public.activity_groups, public.project_aliases, public.import_batches, public.manual_overrides,
    public.klaarin_tasks, public.time_entries, public.task_mappings in share row exclusive mode;

  if public.timeline_import_revision() is distinct from expected then
    raise exception 'Workspace changed. Review the updated selection.' using errcode = '40001';
  end if;

  -- Validate selected projects exist on Master Timeline, all descendants are included, and no protected data exists
  if cardinality(p_ids) > 0 then
    if (select count(*) from public.projects where id = any(p_ids) and in_master_timeline is distinct from false) <> cardinality(p_ids)
      or exists (select 1 from public.activity_groups g where g.project_id = any(p_ids) and g.id <> all(g_ids))
      or exists (select 1 from public.timeline_rows r where r.project_id = any(p_ids) and r.id <> all(a_ids))
      or exists (select 1 from public.klaarin_tasks where project_id = any(p_ids))
      or exists (select 1 from public.manual_overrides where project_id = any(p_ids))
      or exists (select 1 from public.time_entries where project_id = any(p_ids))
      or exists (
        select 1 from public.timeline_entries as entry
        where entry.project_id = any(p_ids)
          and (
            entry.source in ('klaarin', 'manual')
            or entry.klaarin_task_id is not null
            or entry.linked_klaarin_task_id is not null
            or entry.actual_hours > 0
            or exists (select 1 from public.time_entries where entry_id = entry.id)
          )
      ) then
      raise exception 'Project selection changed or contains protected records.' using errcode = '40001';
    end if;
  end if;

  -- Validate selected groups exist and all child activities are included
  if cardinality(g_ids) > 0 then
    if (select count(*) from public.activity_groups where id = any(g_ids)) <> cardinality(g_ids)
      or exists (select 1 from public.timeline_rows r where r.group_id = any(g_ids) and r.id <> all(a_ids)) then
      raise exception 'Activity group selection changed or is incomplete.' using errcode = '40001';
    end if;
  end if;

  -- Validate selected activities exist and contain no protected data
  if cardinality(a_ids) > 0 then
    if (select count(*) from public.timeline_rows where id = any(a_ids)) <> cardinality(a_ids)
      or exists (select 1 from public.klaarin_tasks where row_id = any(a_ids))
      or exists (select 1 from public.manual_overrides where row_id = any(a_ids))
      or exists (
        select 1 from public.timeline_entries as entry
        where entry.row_id = any(a_ids)
          and (
            entry.source in ('klaarin', 'manual')
            or entry.klaarin_task_id is not null
            or entry.linked_klaarin_task_id is not null
            or entry.actual_hours > 0
            or exists (select 1 from public.time_entries where entry_id = entry.id)
          )
      ) then
      raise exception 'Selection changed or contains protected data.' using errcode = '40001';
    end if;

    insert into app_security.deleted_timeline_activities(id)
      select unnest(a_ids)
      on conflict (id) do nothing;

    insert into public.audit_logs(actor, actor_user_id, action, entity_type, entity_id, project_id, summary)
      select editor.full_name, actor, 'row_removed', 'row', id, project_id, 'Permanently removed activity: ' || name
      from public.timeline_rows where id = any(a_ids);

    update public.import_batches as batch
      set details = jsonb_set(batch.details, '{mappings,activities}', (
        select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
        from jsonb_each_text(batch.details #> '{mappings,activities}')
        where value <> all(a_ids)
      ))
      where exists (
        select 1 from jsonb_each_text(batch.details #> '{mappings,activities}')
        where value = any(a_ids)
      );

    delete from public.timeline_rows where id = any(a_ids);
  end if;

  -- Delete eligible activity groups after their activities are removed (FK safe)
  if cardinality(g_ids) > 0 then
    insert into public.audit_logs(actor, actor_user_id, action, entity_type, entity_id, project_id, summary)
      select editor.full_name, actor, 'row_removed', 'row', id, project_id, 'Permanently removed activity group: ' || name
      from public.activity_groups where id = any(g_ids);

    delete from public.activity_groups where id = any(g_ids);
  end if;

  -- Remove deleted projects from Master Timeline while preserving Settings, aliases, and integrations
  if cardinality(p_ids) > 0 then
    insert into public.audit_logs(actor, actor_user_id, action, entity_type, entity_id, project_id, summary)
      select editor.full_name, actor, 'timeline_project_removed', 'project', id, id,
        'Removed project timeline hierarchy from Master Timeline: ' || name
      from public.projects where id = any(p_ids);

    update public.projects set in_master_timeline = false where id = any(p_ids);
  end if;

  update public.workspace_settings set version = version + 1, updated_by = actor where id = 'default'
    returning updated_at into workspace_revision;
  return workspace_revision;
end;
$$;

revoke all on function public.delete_timeline_hierarchy(uuid, text, text[], text[], text[]) from public, anon, authenticated;
grant execute on function public.delete_timeline_hierarchy(uuid, text, text[], text[], text[]) to service_role;

-- Ensure activity group deletion also routes through checked RPCs
revoke delete on public.activity_groups from anon, authenticated;
