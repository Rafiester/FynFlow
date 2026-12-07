# Supabase Edge Functions (Future Phase 02+)

Live Klaarin synchronization Edge Functions and Supabase Cron schedules will be implemented in Phase 02+.

## Scheduled Daily Synchronization
- **Provider:** Supabase Cron + Edge Functions
- **Job Name:** `klaarin-daily-sync`
- **Schedule:** Once daily at **09:00 AM WIB** (`Asia/Jakarta`, UTC+7), including weekends
- **UTC Cron Expression:** `0 2 * * *`
- **Behavior:** Runs server-side independently of whether PM Cortex is open, synchronizing all connected projects with `auto_sync = true` while preserving Excel baselines, manual entries, locked cells, and `manual_overrides`.

## Planned Functions
- `klaarin-daily-sync`: Scheduled daily orchestrator invoking read-only delta ingestion for all enabled connected projects.
- `klaarin-sync-project`: Server-only Edge Function using `KLAARIN_API_TOKEN` from Edge Function secrets for authorized manual **Sync Now** triggers (global or single-project) without altering the next daily `09:00 WIB` schedule.
