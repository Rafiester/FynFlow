-- Mailjet uses the same singleton workspace as workspace_settings.
create table public.mailjet_connection (
  workspace_id text primary key check (workspace_id = 'default'),
  revision uuid not null default gen_random_uuid(),
  account_scope text,
  credentials_ciphertext text,
  verified_at timestamptz,
  sync_token uuid,
  sync_expires_at timestamptz,
  check ((account_scope is null) = (credentials_ciphertext is null)),
  check ((account_scope is null) = (verified_at is null)),
  check ((sync_token is null) = (sync_expires_at is null))
);

insert into public.mailjet_connection (workspace_id) values ('default');

create table public.mailjet_campaigns (
  workspace_id text not null references public.mailjet_connection (workspace_id),
  account_scope text not null,
  campaign_id text not null,
  report_period text check (report_period ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
  sent_at timestamptz,
  campaign jsonb not null check (jsonb_typeof(campaign) = 'object'),
  stats_retrieved_at timestamptz not null,
  primary key (workspace_id, account_scope, campaign_id)
);

create index mailjet_campaigns_period_idx
  on public.mailjet_campaigns (workspace_id, account_scope, report_period, campaign_id);

create table public.mailjet_account_snapshots (
  workspace_id text not null references public.mailjet_connection (workspace_id),
  account_scope text not null,
  synced_at timestamptz not null,
  campaign_count bigint not null check (campaign_count >= 0),
  primary key (workspace_id, account_scope)
);

alter table public.mailjet_connection enable row level security;
alter table public.mailjet_campaigns enable row level security;
alter table public.mailjet_account_snapshots enable row level security;

revoke all on public.mailjet_connection, public.mailjet_campaigns, public.mailjet_account_snapshots
  from public, anon, authenticated;
grant select, update on public.mailjet_connection to service_role;
grant select, insert, update on public.mailjet_campaigns, public.mailjet_account_snapshots to service_role;

-- Commit the campaign rows and the success marker together. A stale worker
-- cannot write after its lease expires or another worker acquires the lease.
create function public.commit_mailjet_campaign_sync(lease uuid, campaigns jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  active_scope text;
  retrieved_at timestamptz := statement_timestamp();
begin
  select c.account_scope into active_scope
  from public.mailjet_connection c
  where c.workspace_id = 'default' and c.sync_token = lease
    and c.sync_expires_at > retrieved_at
  for update;

  if active_scope is null then
    return false;
  end if;

  insert into public.mailjet_campaigns (
    workspace_id, account_scope, campaign_id, report_period, sent_at, campaign, stats_retrieved_at
  )
  select 'default', active_scope, row.id, row.period, row."sentAt", row.campaign, retrieved_at
  from jsonb_to_recordset(campaigns) as row(id text, period text, "sentAt" timestamptz, campaign jsonb)
  on conflict (workspace_id, account_scope, campaign_id) do update set
    report_period = excluded.report_period,
    sent_at = excluded.sent_at,
    campaign = excluded.campaign,
    stats_retrieved_at = excluded.stats_retrieved_at;

  insert into public.mailjet_account_snapshots (workspace_id, account_scope, synced_at, campaign_count)
  select 'default', active_scope, retrieved_at, count(*)
  from public.mailjet_campaigns
  where workspace_id = 'default' and account_scope = active_scope
  on conflict (workspace_id, account_scope) do update set
    synced_at = excluded.synced_at,
    campaign_count = excluded.campaign_count;

  update public.mailjet_connection
  set sync_token = null, sync_expires_at = null
  where workspace_id = 'default' and sync_token = lease;
  return true;
end;
$$;

revoke all on function public.commit_mailjet_campaign_sync(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_mailjet_campaign_sync(uuid, jsonb) to service_role;
