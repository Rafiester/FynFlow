# Supabase Migrations (Future Phase 02+)

Production database migrations are intentionally excluded from Phase 00 & Phase 01.

When Phase 02 PostgreSQL persistence is implemented:
1. Enable Row Level Security (RLS) on every table in exposed schemas.
2. Authorize roles (`administrator`, `project_manager`, `management_viewer`) using server-managed role tables or `app_metadata` — never client-editable `user_metadata`.
3. Use `TO authenticated` combined with explicit authorization predicates (`USING` and `WITH CHECK` on `UPDATE` policies).
4. Add composite and foreign-key indexes for `(project_id, year, month, week)`, `klaarin_task_id`, and `(team_member_id, date)`.
5. Keep source records (`klaarin_tasks`, `timeline_entries`, `excel_import_batches`) strictly separated from `manual_overrides`.
