# Supabase Migrations — FynFlow

Direktori ini berisi seluruh migrasi skema PostgreSQL produksi untuk **FynFlow** yang harus diterapkan secara berurutan (kronologis).

## Daftar Migrasi Aktif

1. `202612070001_init_pm_cortex_schema.sql` — Skema inti workspace (15 tabel utama), indeks, trigger `updated_at`, dan 5 status default. *(Nama file tetap menggunakan `pm_cortex` untuk menjaga kompatibilitas riwayat migrasi Supabase.)*
2. `202612070002_rls_and_security_policies.sql` — Skema internal `app_security` dan kebijakan Row Level Security (`TO authenticated`).
3. `202612080001_add_timeline_row_notes.sql` — Kolom catatan aktivitas (`notes`) pada `timeline_rows`.
4. `202612080002_excel_timeline_import.sql` — Tabel `activity_groups`, `project_aliases`, dan dukungan impor Excel transaksional.
5. `202612080003_excel_timeline_replacement.sql` — Fungsi RPC penggantian timeline Excel secara transaksional.
6. `202612080004_timeline_activity_deletion.sql` — Tabel audit penghapusan aktivitas dan RPC penghapusan aman.
7. `202612080005_hierarchical_timeline_deletion.sql` — Fungsi RPC `public.delete_timeline_hierarchy` untuk penghapusan massal Project, Activity Group, dan Activity.
8. `20261208104117_push_notification_reports.sql` — Tabel `push_notification_reports` beserta kebijakan RLS.
9. `20261208111358_mailjet_campaign_sync.sql` — Tabel `mailjet_connection` (kredensial terenkripsi, server-only), `mailjet_campaigns`, dan `mailjet_account_snapshots`.
10. `20261208114946_mailjet_creative_cache.sql` — Tabel cache HTML email kreatif `mailjet_creatives` beserta kebijakan RLS.
11. `20261208134631_mailjet_sync_status.sql` — Kolom progres dan status kegagalan sinkronisasi pada `mailjet_connection`.

Untuk panduan lengkap penerapan migrasi, verifikasi RLS, dan skema tabel, lihat:
- [docs/SUPABASE_SETUP.md](../../docs/SUPABASE_SETUP.md)
- [docs/DATABASE.md](../../docs/DATABASE.md)
