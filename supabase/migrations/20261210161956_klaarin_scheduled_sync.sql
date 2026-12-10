-- Phase 5: Automatic Klaarin daily synchronization at 09:00 WIB (02:00 UTC)
-- powered by Supabase pg_cron + pg_net + Vault, plus execution history monitoring.

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

create extension if not exists pg_net with schema "extensions";

create table public.klaarin_scheduled_sync_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  trigger text not null check (trigger in ('cron', 'manual', 'retry')),
  status text not null default 'running'
    check (status in ('running', 'succeeded', 'partial', 'failed', 'skipped')),
  attempt integer not null default 1 check (attempt >= 1),
  max_attempts integer not null default 3 check (max_attempts >= 1),
  parent_run_id uuid references public.klaarin_scheduled_sync_runs (id) on delete set null,
  requested_by uuid,
  started_at timestamptz not null default now(),
  lease_until timestamptz not null default now() + interval '5 minutes',
  finished_at timestamptz,
  next_retry_at timestamptz,
  steps jsonb not null default '{}'::jsonb check (jsonb_typeof(steps) = 'object'),
  summary jsonb check (summary is null or jsonb_typeof(summary) = 'object'),
  error text
);

create unique index klaarin_scheduled_sync_one_active_uidx
  on public.klaarin_scheduled_sync_runs (workspace_id)
  where status = 'running';

create index klaarin_scheduled_sync_recent_idx
  on public.klaarin_scheduled_sync_runs (workspace_id, started_at desc);

alter table public.klaarin_scheduled_sync_runs enable row level security;

revoke all on public.klaarin_scheduled_sync_runs
  from public, anon, authenticated, service_role;

grant select, insert, update
  on public.klaarin_scheduled_sync_runs
  to service_role;

-- Dispatches the daily automated Klaarin sync to Vercel using Vault-stored URL & Bearer secret.
-- Safely no-ops if Vault secrets have not been provisioned yet.
create or replace function public.trigger_klaarin_daily_sync()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  select decrypted_secret into v_url
  from vault.decrypted_secrets
  where name = 'klaarin_daily_sync_url'
  limit 1;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'klaarin_daily_sync_secret'
  limit 1;

  if v_url is null or length(trim(v_url)) = 0 or v_secret is null or length(trim(v_secret)) = 0 then
    return null;
  end if;

  select net.http_post(
    url := trim(v_url),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || trim(v_secret)
    ),
    body := jsonb_build_object('trigger', 'cron'),
    timeout_milliseconds := 10000
  ) into v_request_id;

  return v_request_id;
end;
$$;

revoke all on function public.trigger_klaarin_daily_sync() from public, anon, authenticated, service_role;
grant execute on function public.trigger_klaarin_daily_sync() to postgres, service_role;

-- Read-only monitoring inspection for cron.job, cron.job_run_details, and net._http_response
-- without exposing any decrypted secrets or request headers.
create or replace function public.read_klaarin_cron_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_db_tz text;
  v_job jsonb;
  v_runs jsonb;
  v_http jsonb;
  v_has_url boolean;
  v_has_secret boolean;
begin
  select current_setting('TIMEZONE') into v_db_tz;

  select jsonb_build_object(
    'jobid', j.jobid,
    'jobname', j.jobname,
    'schedule', j.schedule,
    'active', j.active
  ) into v_job
  from cron.job j
  where j.jobname = 'klaarin-daily-sync'
  limit 1;

  select coalesce(jsonb_agg(r order by r.start_time desc), '[]'::jsonb) into v_runs
  from (
    select d.runid, d.status, d.return_message, d.start_time, d.end_time
    from cron.job_run_details d
    join cron.job j on j.jobid = d.jobid
    where j.jobname = 'klaarin-daily-sync'
    order by d.start_time desc
    limit 10
  ) r;

  select coalesce(jsonb_agg(h order by h.created desc), '[]'::jsonb) into v_http
  from (
    select id, status_code, timed_out, error_msg, created
    from net._http_response
    order by created desc
    limit 10
  ) h;

  select exists(select 1 from vault.decrypted_secrets where name = 'klaarin_daily_sync_url' and length(trim(decrypted_secret)) > 0)
    into v_has_url;
  select exists(select 1 from vault.decrypted_secrets where name = 'klaarin_daily_sync_secret' and length(trim(decrypted_secret)) > 0)
    into v_has_secret;

  return jsonb_build_object(
    'dbTimezone', v_db_tz,
    'job', v_job,
    'cronRuns', v_runs,
    'httpResponses', v_http,
    'vaultConfigured', (v_has_url and v_has_secret),
    'vaultUrlConfigured', v_has_url,
    'vaultSecretConfigured', v_has_secret
  );
end;
$$;

revoke all on function public.read_klaarin_cron_status() from public, anon, authenticated, service_role;
grant execute on function public.read_klaarin_cron_status() to service_role;

-- Idempotently register the 09:00 WIB (02:00 UTC) daily schedule.
do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job where jobname = 'klaarin-daily-sync'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'klaarin-daily-sync',
    '0 2 * * *',
    'select public.trigger_klaarin_daily_sync();'
  );
end;
$$;
