-- Reuse the import transaction and its workspace revision check for scoped removal.
create function public.apply_timeline_import_with_removals(actor uuid, expected text, delta jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  removed_count integer;
begin
  perform public.apply_timeline_import(actor, expected, delta - 'remove');
  lock table public.time_entries in share mode;

  with periods as (
    select year, month, week,
      daterange(
        make_date(year, month, 1 + 7 * (week - 1)),
        case when week = 4 then (make_date(year, month, 1) + interval '1 month')::date
             else make_date(year, month, 1 + 7 * week)
        end
      ) as dates
    from jsonb_to_recordset(delta->'scope'->'periods') as period(year integer, month integer, week integer)
  )
  delete from public.timeline_entries as entry
  using periods as period
  where entry.id in (select jsonb_array_elements_text(delta->'remove'))
    and entry.project_id in (select jsonb_array_elements_text(delta->'scope'->'projectIds'))
    and (entry.year, entry.month, entry.week) = (period.year, period.month, period.week)
    and entry.source = 'excel'
    and entry.linked_klaarin_task_id is null
    and entry.klaarin_task_id is null
    and (select range_agg(dates) from periods) @> daterange(entry.start_date, entry.end_date, '[]')
    and not exists (select 1 from public.time_entries as logged where logged.entry_id = entry.id);

  get diagnostics removed_count = row_count;
  if removed_count is distinct from jsonb_array_length(delta->'remove') then
    raise exception 'Timeline entries changed or are protected. Review the workbook again.' using errcode='40001';
  end if;
end;
$$;

revoke all on function public.apply_timeline_import_with_removals(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.apply_timeline_import_with_removals(uuid,text,jsonb) to service_role;
