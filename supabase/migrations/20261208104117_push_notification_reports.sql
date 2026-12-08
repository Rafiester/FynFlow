create table public.push_notification_reports (
  workspace_id text not null default 'default' check (workspace_id = 'default'),
  period text not null check (period ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
  rows jsonb not null check (jsonb_typeof(rows) = 'array'),
  revision uuid not null,
  primary key (workspace_id, period)
);

alter table public.push_notification_reports enable row level security;

revoke all on public.push_notification_reports from public, anon, authenticated;
grant select, insert on public.push_notification_reports to authenticated;
grant update (rows, revision) on public.push_notification_reports to authenticated;

create policy push_notification_reports_read on public.push_notification_reports
  for select to authenticated
  using (workspace_id = 'default' and (select app_security.current_app_role()) is not null);

create policy push_notification_reports_insert on public.push_notification_reports
  for insert to authenticated
  with check (workspace_id = 'default' and (select app_security.can_edit_reporting()));

create policy push_notification_reports_update on public.push_notification_reports
  for update to authenticated
  using (workspace_id = 'default' and (select app_security.can_edit_reporting()))
  with check (workspace_id = 'default' and (select app_security.can_edit_reporting()));
