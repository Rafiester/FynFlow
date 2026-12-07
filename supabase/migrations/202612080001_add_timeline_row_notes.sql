-- Add activity-level rich-text notes fields to timeline_rows.
-- Independent of weekly/monthly cell overrides & comments and activity status.

alter table public.timeline_rows
  add column if not exists notes text,
  add column if not exists notes_json jsonb,
  add column if not exists notes_html text,
  add column if not exists notes_updated_at timestamptz,
  add column if not exists notes_updated_by text;
