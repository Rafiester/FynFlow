alter table public.mailjet_connection
  add column sync_started_at timestamptz,
  add column sync_progress jsonb,
  add column last_sync_failure jsonb;
-- The existing service-role-only grants and RLS also apply to these columns.
