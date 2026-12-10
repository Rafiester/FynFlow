create table public.klaarin_mcp_connection (
  workspace_id text primary key check (workspace_id = 'default'),
  grant_id uuid not null default gen_random_uuid(),
  client_id text,
  redirect_uri text,
  access_ciphertext text,
  expires_at timestamptz,
  last_success jsonb,
  checks jsonb not null default '[]'::jsonb,
  check (jsonb_typeof(checks) = 'array' and jsonb_array_length(checks) <= 5),
  check ((access_ciphertext is null) = (expires_at is null))
);

alter table public.klaarin_mcp_connection enable row level security;
revoke all on public.klaarin_mcp_connection from public, anon, authenticated, service_role;
grant select, update (grant_id, client_id, redirect_uri, access_ciphertext, expires_at, last_success, checks)
  on public.klaarin_mcp_connection to service_role;

insert into public.klaarin_mcp_connection (workspace_id) values ('default');
