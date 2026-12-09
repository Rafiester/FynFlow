# Dokumentasi Database & Skema PostgreSQL — FynFlow

Dokumen ini merangkum seluruh tabel PostgreSQL, relasi antar-tabel, fungsi RPC transaksional, kebijakan isolasi workspace, dan strategi migrasi di `supabase/migrations/`.

## Daftar Isi

- [1. Diagram Relasi Tabel Utama](#1-diagram-relasi-tabel-utama)
- [2. Daftar Lengkap Tabel & Fungsinya](#2-daftar-lengkap-tabel--fungsinya)
- [3. Skema Non-Ekspos `app_security`](#3-skema-non-ekspos-app_security)
- [4. Fungsi RPC Transaksional](#4-fungsi-rpc-transaksional)
- [5. Urutan & Riwayat 12 Migrasi](#5-urutan--riwayat-12-migrasi)
- [6. Strategi Migrasi & Isolasi Workspace](#6-strategi-migrasi--isolasi-workspace)

---

## 1. Diagram Relasi Tabel Utama

```mermaid
erDiagram
  user_profiles {
    uuid id PK
    text email
    text full_name
    text role
    text status
  }

  projects {
    text id PK
    text code
    text name
    text integration_mode
    boolean in_master_timeline
    boolean is_archived
  }

  project_aliases {
    text project_id FK
    text alias_key
  }

  activity_groups {
    text id PK
    text project_id FK
    text name
    int sort_order
  }

  timeline_rows {
    text id PK
    text project_id FK
    text group_id FK
    text name
    text status
    text notes
  }

  timeline_entries {
    text id PK
    text project_id FK
    text row_id FK
    int year
    int month
    int week
    text source
  }

  manual_overrides {
    text cell_key PK
    text project_id FK
    text row_id FK
    int override_count
  }

  project_integrations {
    text project_id PK
    bigint klaarin_project_id
    boolean auto_sync
  }

  klaarin_tasks {
    text id PK
    text project_id FK
    text row_id FK
    text klaarin_task_id
  }

  projects ||--o{ project_aliases : "memiliki alias"
  projects ||--o{ activity_groups : "memiliki grup"
  projects ||--o{ timeline_rows : "memiliki aktivitas"
  activity_groups ||--o{ timeline_rows : "mengelompokkan"
  timeline_rows ||--o{ timeline_entries : "memiliki entri"
  timeline_rows ||--o{ manual_overrides : "override terpisah"
  projects ||--o| project_integrations : "konfigurasi Klaarin"
  projects ||--o{ klaarin_tasks : "tugas tersinkron"
```

---

## 2. Daftar Lengkap Tabel & Fungsinya

### 2.1 Autentikasi & Konfigurasi Workspace

| Tabel (`public.*`) | Deskripsi |
|---|---|
| `user_profiles` | Tabel otoritatif peran (`administrator`, `project_manager`, `management_viewer`) dan status (`active`, `invited`, `deactivated`) yang terhubung ke `auth.users(id)`. |
| `workspace_settings` | Pengaturan global workspace tunggal (`id = 'default'`): kapasitas jam kerja harian, hari libur, jadwal auto-sync Klaarin, dan perilaku unmapped task. |
| `activity_statuses` | Daftar status aktivitas yang dapat dikustomisasi (default 5 status awal: *Not Started*, *On Progress*, *Review*, *Done*, *Pending*). |

### 2.2 Master Timeline, Impor Excel & Workload

| Tabel (`public.*`) | Deskripsi |
|---|---|
| `projects` | Master data proyek (`code`, `name`, `department`, `integration_mode`, `in_master_timeline`, `is_archived`). |
| `project_aliases` | Alias nama proyek untuk pencocokan deterministik saat impor Excel. |
| `activity_groups` | Pengelompokan aktivitas level kedua di dalam proyek pada Master Timeline. |
| `timeline_rows` | Baris aktivitas individual (`group_id` opsional, `status`, `notes` rich-text, urutan tampilan). |
| `timeline_entries` | Entri laporan per bucket mingguan (`year`, `month`, `week` 1–4) dari tiga sumber (`excel`, `klaarin`, `manual`) beserta catatan/komentar dan status lock. |
| `manual_overrides` | Koleksi override angka terpisah per `cell_key` agar tidak pernah merusak data sumber asli maupun perhitungan beban kerja. |
| `team_members` | Master data anggota tim/developer beserta kapasitas default. |
| `time_entries` | Catatan jam kerja aktual (`actual_hours`) per tanggal untuk perhitungan Team Workload. |
| `import_batches` | Riwayat impor workbook Excel (metadata sumber, jumlah baris, dan audit). |

### 2.3 Integrasi Klaarin & Audit

| Tabel (`public.*`) | Deskripsi |
|---|---|
| `project_integrations` | Pemetaan 1-ke-1 antara proyek FynFlow dan `klaarin_project_id`, `sync_start_date`, `auto_sync`, serta `default_activity_row_name`. |
| `klaarin_tasks` | Snapshot tugas Klaarin terindeks oleh `klaarin_task_id` unik (`row_id = null` menandakan antrean Unmapped Tasks). |
| `task_mappings` | Aturan pemetaan deterministik (`tag`, `category`, `timeline_id`, `manual`) ke target `timeline_rows`. |
| `sync_logs` | Riwayat sinkronisasi (cakupan proyek, pemicu manual/otomatis, jumlah baru/diperbarui/override, dan pesan error). |
| `audit_logs` | Log audit perubahan kritis termasuk impor Excel dan penghapusan hierarkis. |

### 2.4 Tools Pelaporan (Push Notification & Mailjet)

| Tabel (`public.*`) | Deskripsi |
|---|---|
| `push_notification_reports` | Laporan performa push notification bulanan per `period` (`YYYY-MM`) dalam format JSON tervalidasi. |
| `mailjet_connection` | Status koneksi Mailjet, ciphertext kredensial AES-256-GCM, `key_version`, `account_scope` (SHA-256 API key), `sync_started_at`, `sync_progress`, dan `last_sync_failure`. **Diblokir dari akses klien/RLS.** |
| `mailjet_campaigns` | Statistik kampanye Mailjet per `account_scope` dan `campaign_id` (10 metrik terstruktur + `stats_retrieved_at`). |
| `mailjet_account_snapshots` | Ringkasan snapshot sinkronisasi terakhir per `account_scope`. |
| `mailjet_creatives` | Cache HTML kreatif email yang sudah disanitasi dan di-inline gambarnya per `account_scope` dan `campaign_id`. |

---

## 3. Skema Non-Ekspos `app_security`

Skema `app_security` sengaja **tidak diekspos** melalui PostgREST Data API dan berisi:

- `app_security.current_app_role()` — Mengambil peran pengguna aktif saat ini dari `public.user_profiles`.
- `app_security.is_active_user()` — Memastikan akun berstatus `active` (menolak `deactivated` secara langsung di level database).
- `app_security.is_admin()` — Pengecekan peran `administrator`.
- `app_security.can_edit_reporting()` — Pengecekan peran `administrator` atau `project_manager`.
- `app_security.deleted_timeline_activities` — Catatan audit internal untuk aktivitas Master Timeline yang telah dihapus.

---

## 4. Fungsi RPC Transaksional

Beberapa operasi sensitif dijalankan melalui fungsi PostgreSQL `SECURITY INVOKER` dengan penguncian tabel (`SHARE ROW EXCLUSIVE`) dan pemeriksaan revisi optimistik (`SQLSTATE 40001` saat konflik):

1. **Impor & Penggantian Excel Transaksional** (`202612080002` & `202612080003`): Memastikan seluruh grup, baris, alias, dan entri diperbarui atomik tanpa kondisi setengah tersimpan.
2. **Penghapusan Aktivitas & Hierarki (`public.delete_timeline_hierarchy`)** (`202612080004` & `202612080005`):
   - Memeriksa revisi timeline agar tidak menimpa perubahan pengguna lain.
   - Menghapus dengan urutan aman Foreign Key: `timeline_rows` → `activity_groups` → menandai `projects.in_master_timeline = false` (master data proyek, alias, dan pengaturan integrasi tetap aman).
   - Menolak penghapusan jika masih terdapat dependensi terlindungi (`klaarin_tasks`, `time_entries`, `manual_overrides`, atau entri `manual`).

---

## 5. Urutan & Riwayat 12 Migrasi

Seluruh migrasi berada di `supabase/migrations/` dan harus dijalankan dalam urutan leksikografis/kronologis persis berikut:

1. `202612070001_init_pm_cortex_schema.sql`
2. `202612070002_rls_and_security_policies.sql`
3. `202612080001_add_timeline_row_notes.sql`
4. `202612080002_excel_timeline_import.sql`
5. `202612080003_excel_timeline_replacement.sql`
6. `202612080004_timeline_activity_deletion.sql`
7. `202612080005_hierarchical_timeline_deletion.sql`
8. `20261208104117_push_notification_reports.sql`
9. `20261208111358_mailjet_campaign_sync.sql`
10. `20261208114946_mailjet_creative_cache.sql`
11. `20261208134631_mailjet_sync_status.sql`
12. `20261208190432_protect_workspace_migration.sql`
13. `20261209061624_grant_workspace_migration_privileges.sql`
14. `20261209073039_repair_production_database_permissions.sql`

> **Penamaan Legacy:** Jangan mengubah nama file `202612070001_init_pm_cortex_schema.sql` pada database yang sudah berjalan karena Supabase CLI mencatat versi migrasi berdasarkan prefix timestamp dan nama file tersebut.

---

## 6. Strategi Migrasi & Isolasi Workspace

- **Model Workspace:** FynFlow menerapkan model **shared internal organization workspace** (`workspace_settings.id = 'default'`) dengan pemisahan hak akses ketat berdasarkan peran di `public.user_profiles`.
- **Isolasi Akun Mailjet:** Data `mailjet_campaigns`, `mailjet_account_snapshots`, dan `mailjet_creatives` dipartisi berdasarkan kolom `account_scope` (`SHA-256` dari Mailjet API Key). Jika akun Mailjet diputus lalu dihubungkan ke akun berbeda, data kedua akun tidak saling tercampur; dan jika dihubungkan kembali ke akun yang sama, laporan lama tetap dapat diakses.
- **Aturan Pembuatan Migrasi Baru:** Selalu buat migrasi baru bersifat *additive* melalui `npx supabase migration new <nama_migrasi>`, aktifkan RLS pada setiap tabel baru, dan uji terlebih dahulu sebelum menjalankan `npx supabase db push` ke produksi.

## 7. Matriks Izin Aplikasi

Administrator, Project Manager, dan Management Viewer menggunakan role PostgreSQL `authenticated` saat memakai sesi pengguna. RLS membaca role aplikasi dari `public.user_profiles`. Route server yang telah memeriksa sesi dan role menggunakan `service_role` untuk operasi administratif tertentu.

| Fitur | Role aplikasi | Role database dan operasi |
| --- | --- | --- |
| Login dan aktivasi undangan | Pemilik akun | Supabase Auth menangani login dan token. `authenticated` membaca profil sendiri. Server menggunakan `service_role` untuk mengubah status undangan yang sudah diklaim. |
| User Management dan audit pengguna | Administrator aktif | Server memanggil Supabase Auth Admin API untuk undangan dan perubahan akun. `service_role` membaca profil, melakukan upsert profil undangan, memperbarui nama, role atau status, dan memasukkan audit pengguna. |
| Dashboard, Master Timeline, Team Workload | Pengguna reporting | `authenticated` membaca tabel reporting dan menjalankan `workspace_records_revision` dengan RLS. |
| Edit timeline dan override | Administrator dan Project Manager aktif | `authenticated` menjalankan `save_workspace_edits` dengan RLS. Fungsi melakukan upsert baris dan sel yang diizinkan, override, audit reporting dan log sinkronisasi simulasi. Penghapusan langsung dibatasi pada manual override. |
| Hapus struktur timeline | Administrator dan Project Manager aktif | Server menggunakan `service_role` untuk `timeline_import_revision` dan RPC penghapusan. RPC memeriksa aktor, revisi, dependensi, lalu menghapus baris atau grup, memperbarui metadata dan mencatat audit. |
| Workspace Settings | Administrator aktif untuk perubahan | `authenticated` membaca pengaturan dengan RLS. Administrator menggunakan `save_workspace_edits` untuk upsert pengaturan, proyek, status, integrasi dan aturan pemetaan. |
| Impor Excel dan penggantian | Administrator dan Project Manager aktif sesuai lingkup impor. Penggantian terkonfirmasi melalui route Administrator. | `service_role` menjalankan `timeline_import_revision`, `apply_timeline_import` dan `apply_timeline_import_with_removals`. RPC memeriksa aktor dan revisi sebelum upsert, penghapusan sel historis yang memenuhi syarat, dan perubahan metadata impor. |
| Migrasi workspace | Administrator aktif | `authenticated` membaca tujuan untuk snapshot. `service_role` menjalankan `migrate_workspace_snapshot` untuk insert dan pembandingan record, dengan transaksi yang dibatalkan jika terjadi konflik. |
| Push Notification Report | Semua role aktif membaca. Administrator dan Project Manager aktif menyimpan. | `authenticated` memakai `SELECT`, `INSERT`, dan `UPDATE (rows, revision)` pada `push_notification_reports`, melalui RLS. |
| Koneksi dan sinkronisasi Mailjet | Administrator aktif mengatur koneksi. Administrator dan Project Manager aktif menjalankan sinkronisasi. | Server menggunakan `service_role` untuk membaca dan memperbarui `mailjet_connection`, mengelola lease, dan menjalankan `commit_mailjet_campaign_sync`. |
| Statistik dan cache kreatif Mailjet | Semua role aktif melalui route server | `service_role` membaca snapshot dan kampanye serta membaca atau upsert cache kreatif. Tabel Mailjet, termasuk ciphertext kredensial, tidak dapat diakses oleh role klien. |
| Backup dan pemulihan | Administrator aktif | Ekspor membaca workspace dan laporan push sebagai `authenticated` dan membaca arsip kampanye sebagai `service_role`. Snapshot disimpan di direktori privat. Pemulihan timeline menggunakan jalur migrasi terkonfirmasi. |

### Perubahan izin produksi

| Objek | Izin baru untuk `service_role` | Operasi yang memerlukan izin |
| --- | --- | --- |
| `user_profiles` | `SELECT (id, email, full_name, role, status, created_at, updated_at)`, `INSERT (id, email, full_name, role, status)`, dan `UPDATE (id, email, full_name, role, status)` | Daftar profil, respons perubahan profil, aktivasi dan upsert undangan. PostgREST memakai kolom payload pada cabang konflik, termasuk `id`. Izin lock profil dari migrasi sebelumnya tetap berlaku. |
| `projects` | `UPDATE (in_master_timeline)` | Lampirkan atau lepas proyek dari Master Timeline tanpa menghapus master proyek. |
| `timeline_rows` | `UPDATE (group_id, excel_source, status_id, notes, notes_json, notes_html, notes_updated_at, notes_updated_by)` dan `DELETE` | Upsert impor Excel dan penghapusan aktivitas yang sudah diperiksa. |
| `timeline_entries` | `UPDATE (excel, import_batch_id)` dan `DELETE` | Perbarui sel dari impor dan hapus sel historis yang memenuhi syarat. |
| `import_batches` | `UPDATE (details)` | Bersihkan referensi ke aktivitas yang dihapus. |
| `workspace_settings` | `UPDATE (version, updated_by)` | Naikkan revisi workspace setelah impor atau penghapusan. |
| `app_security.deleted_timeline_activities` | `SELECT (id)` | PostgreSQL membaca kunci konflik saat RPC penghapusan mencatat ID yang terhapus dengan `ON CONFLICT (id) DO NOTHING`. |

Audit katalog FynFlow-Live menemukan bahwa `GET /api/admin/users` memakai `service_role`, sedangkan migrasi 13 hanya memberi akses baca `id`, `role`, dan `status` untuk pemeriksaan aktor migrasi. Izin untuk schema, sequence, dan eksekusi RPC sudah sesuai dengan jalur aplikasi. Tabel aplikasi yang diaudit tidak memakai sequence.

Migrasi juga mencabut privilege klien di luar RLS seperti `TRUNCATE` dari tabel reporting dan profil, mencabut penulisan profil dan tabel reporting yang hanya dibaca oleh klien, serta membatasi audit pengguna ke server. Kebijakan RLS yang ada tetap berlaku.
