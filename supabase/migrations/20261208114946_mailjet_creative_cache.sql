create table public.mailjet_creatives (
  workspace_id text not null,
  account_scope text not null,
  campaign_id text not null,
  source text not null check (source ~ '^draft-[1-9][0-9]*$'),
  retrieved_at timestamptz not null,
  creative jsonb not null,
  primary key (workspace_id, account_scope, campaign_id, source),
  foreign key (workspace_id, account_scope, campaign_id)
    references public.mailjet_campaigns (workspace_id, account_scope, campaign_id)
    on delete cascade
);

alter table public.mailjet_creatives enable row level security;
revoke all on public.mailjet_creatives from public, anon, authenticated;
grant select, insert, update on public.mailjet_creatives to service_role;
