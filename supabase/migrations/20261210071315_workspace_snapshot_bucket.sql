insert into storage.buckets (id, name, public, allowed_mime_types)
values ('workspace-snapshots', 'workspace-snapshots', false, array['application/json'])
on conflict (id) do update
  set public = false, allowed_mime_types = excluded.allowed_mime_types;

-- Restrictive policies also exclude this bucket from any broader client policy.
-- The existing server-side service role bypasses RLS. No client grants are needed.
create policy workspace_snapshots_server_only on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id <> 'workspace-snapshots')
  with check (bucket_id <> 'workspace-snapshots');

create policy workspace_snapshot_bucket_server_only on storage.buckets
  as restrictive for all to anon, authenticated
  using (id <> 'workspace-snapshots')
  with check (id <> 'workspace-snapshots');
