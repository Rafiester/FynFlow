# Dokumentasi Integrasi Klaarin — FynFlow

Dokumen ini menjelaskan arsitektur, alur konfigurasi, mode koneksi, aturan pemetaan aktivitas, antrean Unmapped Tasks, jadwal sinkronisasi, serta status **Mock Mode vs Produksi** untuk integrasi **Klaarin** di **FynFlow**.

## Daftar Isi

- [1. Prinsip Integrasi & Status Implementasi](#1-prinsip-integrasi--status-implementasi)
- [2. Mode Koneksi Proyek](#2-mode-koneksi-proyek)
- [3. Mengelola Pemetaan Proyek (Tab Projects)](#3-mengelola-pemetaan-proyek-tab-projects)
- [4. Aturan Pemetaan Aktivitas (Tab Mapping Rules)](#4-aturan-pemetaan-aktivitas-tab-mapping-rules)
- [5. Antrean Unmapped Tasks (Tab Unmapped Tasks)](#5-antrean-unmapped-tasks-tab-unmapped-tasks)
- [6. Sinkronisasi, Jadwal 09:00 WIB & Riwayat](#6-sinkronisasi-jadwal-0900-wib--riwayat)
- [7. Dampak ke Master Timeline, Workload & Manual Override](#7-dampak-ke-master-timeline-workload--manual-override)
- [8. Batasan & Safeguards](#8-batasan--safeguards)

---

## 1. Prinsip Integrasi & Status Implementasi

- **Read-Only Ingestion:** FynFlow **tidak pernah** membuat, mengubah, atau menghapus task di Klaarin. FynFlow hanya membaca snapshot task untuk konsolidasi Master Timeline dan Team Workload.
- **Konfigurasi Dinamis:** Tidak ada ID proyek Klaarin yang di-hardcode di aplikasi; Administrator dapat memetakan ID proyek Klaarin mana pun secara dinamis atau menjalankan proyek sebagai standalone.
- **Status Implementasi Saat Ini (Mock Mode vs Phase 02+):**
  - Seluruh antarmuka Integration Center (5 tab Klaarin), pemetaan proyek, Auto Sync toggle, aturan mapping, manual Unmapped Tasks assignment, riwayat sinkronisasi, serta simulasi sinkronisasi (`Sync Now (Mock)`) **sudah terimplementasi penuh**.
  - Koneksi HTTP live ke API Klaarin dan **Supabase Edge Functions + Cron** (`klaarin-daily-sync` & `klaarin-sync-project`) berstatus **Planned (Phase 02+)** — belum ada panggilan API live Klaarin di server saat ini.

---

## 2. Mode Koneksi Proyek

Setiap proyek aktif di FynFlow beroperasi dalam salah satu dari tiga mode berikut:

| Mode Koneksi | Penjelasan |
|---|---|
| **Hybrid** | Proyek menggabungkan data historis baseline Excel/manual dengan data sinkronisasi Klaarin (mulai dari *Sync Start Date* yang dikonfigurasi). |
| **Klaarin Sync** | Proyek terhubung ke `klaarinProjectId` dan mengambil data aktivitas langsung dari sinkronisasi Klaarin. |
| **Standalone** | Proyek tidak memiliki `klaarinProjectId`; seluruh pelaporan dikelola melalui impor Excel baseline atau entri manual di FynFlow. |

---

## 3. Mengelola Pemetaan Proyek (Tab Projects)

Buka **System → Integration**, pilih kartu **Klaarin**, lalu buka tab **Projects**:

1. **Mencari & Memfilter:** Gunakan kotak pencarian (*Search projects…*) dan filter *Connection Mode* (*All modes*, *Hybrid*, *Klaarin Sync*, *Standalone*).
2. **Menambah Pemetaan Baru:** Klik **Add Project Mapping** (khusus Administrator):
   - Pilih **Existing Project** atau **Create New Project**.
   - Masukkan **Klaarin Project ID** (bilangan bulat positif), atau kosongkan untuk mode Standalone.
   - Klik **Test** untuk menjalankan pengecekan struktural (mock test).
   - Atur **Display Name in Klaarin** (opsional), **Sync Start Date**, **Default Activity Row**, dan toggle **Daily Automatic Synchronization**.
   - Klik **Save Mapping**.
3. **Aksi Per Proyek (Menu `⋯`):**
   - **Sync project now:** Memicu sinkronisasi satu proyek spesifik (tersedia untuk proyek terhubung, tanpa mengubah jadwal harian).
   - **Edit mapping / Connect to Klaarin:** Membuka dialog konfigurasi lengkap (termasuk *Sync Start Date* dan *Default Activity Row*).
   - **Disconnect:** Memutus proyek dari Klaarin (memerlukan konfirmasi). Seluruh entri timeline, baseline Excel, dan manual override **tetap dipertahankan** dalam mode Standalone.
4. **Toggle Auto Sync:** Gunakan sakelar pada kolom **Auto Sync** untuk mengikutsertakan atau mengecualikan proyek dari jadwal harian 09:00 WIB.

---

## 4. Aturan Pemetaan Aktivitas (Tab Mapping Rules)

FynFlow memetakan task Klaarin ke baris aktivitas Master Timeline secara **deterministik** (tanpa AI/fuzzy matching) berdasarkan 4 jenis aturan:

- **Tag** (`tag`) — mencocokkan label/tag task Klaarin.
- **Category** (`category`) — mencocokkan kategori task.
- **Timeline ID** (`timeline_id`) — mencocokkan ID timeline sumber.
- **Manual** (`manual`) — aturan pemetaan manual eksplisit.

Untuk menambah aturan baru, klik **Add Rule** (khusus Administrator), pilih **Project**, **Rule Type**, isi **Match Value**, pilih **Target Timeline Row**, atur status **Rule Enabled**, lalu simpan. Setiap aturan dapat diaktifkan/dinonaktifkan kapan saja menggunakan toggle **Enabled**.

---

## 5. Antrean Unmapped Tasks (Tab Unmapped Tasks)

Task yang tersinkronisasi dari Klaarin tanpa aturan pemetaan yang cocok **tidak pernah** otomatis dimasukkan ke *Additional Request* atau diklasifikasikan oleh AI. Task tersebut masuk ke antrean **Unmapped Tasks** (jumlah pending tampil langsung pada label tab).

Cara memetakan:
1. Buka tab **Unmapped Tasks**.
2. Tinjau `klaarinTaskId`, nama proyek, status task, judul, serta metadata kategori/tag.
3. Pilih baris target pada dropdown **Assign timeline row…** untuk langsung memindahkan task tersebut ke baris Master Timeline terkait.

---

## 6. Sinkronisasi, Jadwal 09:00 WIB & Riwayat

- **Jadwal Harian Target (Tab Settings):**
  - Waktu: **09:00 WIB** (`Asia/Jakarta`, UTC+7) setiap hari **termasuk akhir pekan**.
  - Ekspresi Cron UTC (Phase 02+ Supabase Cron): `0 2 * * *` (job `klaarin-daily-sync`).
  - Toggle **Daily Automatic Synchronization** dan opsi **Unmapped Task Handling** (*Queue in Unmapped Tasks* atau *Assign to project default row*) dapat diatur di tab **Settings** (khusus Administrator).
- **Sinkronisasi Manual:** Klik **Sync Now (Mock)** pada header workspace Klaarin (untuk semua proyek terhubung) atau **Sync project now** pada menu baris proyek. Saat aktif, progress bar inline muncul dan otomatis menghilang begitu sinkronisasi selesai disertai notifikasi toast.
- **Riwayat Sinkronisasi (Tab Sync History):** Menampilkan cakupan proyek, pemicu (*Scheduled* / *Manual*), hasil (*Succeeded* / *Failed*), ringkasan perubahan (*new*, *updated*, *unchanged*, *overrides kept*), dan timestamp WIB. Klik baris untuk memperluas detail pesan atau error.

---

## 7. Dampak ke Master Timeline, Workload & Manual Override

- **Master Timeline:** Task multi-minggu muncul pada setiap bucket mingguan (`W1`–`W4`) yang tumpang tindih, namun tetap dihitung sekali dalam total tiket unik Klaarin. Judul komentar timeline selalu ditampilkan *verbatim* sesuai judul sumber.
- **Team Workload:** Jam estimasi (*Estimated Hours*) untuk task multi-minggu didistribusikan proporsional berdasarkan hari kerja aktual, sementara jam aktual (*Actual Hours*) dicatat ketat pada tanggal log. Estimasi dan aktual **tidak pernah dijumlahkan** untuk task yang sama.
- **Perlindungan Manual Override:** Angka yang di-override secara manual disimpan terpisah pada `manual_overrides` per `cellKey`. Sinkronisasi Klaarin **tidak pernah** menimpa override aktif, dan override **tidak pernah** membuat task palsu maupun mengubah perhitungan Team Workload.

---

## 8. Batasan & Safeguards

- Jika sinkronisasi gagal, snapshot terakhir yang berhasil tetap dipertahankan tanpa kehilangan data.
- Duplikasi antara catatan Excel/manual dan task Klaarin dicegah melalui tautan eksplisit `linkedKlaarinTaskId` oleh pengguna.
- Aktivitas Master Timeline yang terikat dengan `klaarin_tasks`, `time_entries`, `manual_overrides`, atau entri `manual` dilindungi dari penghapusan massal (server menolak dengan HTTP `409` beserta rincian pemblokir).
