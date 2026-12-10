# Panduan Pengguna — FynFlow

Panduan operasional harian untuk menggunakan seluruh modul **FynFlow** bagi **Administrator**, **Project Manager**, dan **Management Viewer**.

## Daftar Isi

- [1. Masuk & Navigasi Dasar](#1-masuk--navigasi-dasar)
- [2. Dashboard](#2-dashboard)
- [3. Master Timeline & Impor Excel](#3-master-timeline--impor-excel)
- [4. Team Workload](#4-team-workload)
- [5. Push Notification Report](#5-push-notification-report)
- [6. Email Marketing Report](#6-email-marketing-report)
- [7. Integration Center](#7-integration-center)
- [8. User Management (Khusus Administrator)](#8-user-management-khusus-administrator)
- [9. Settings, Backup & Tema](#9-settings-backup--tema)

---

## 1. Masuk & Navigasi Dasar

- **Login:** Buka `/login`, masukkan email kerja dan kata sandi Anda. Jika akun Anda baru diundang oleh Administrator, klik tautan undangan di email untuk mengatur kata sandi terlebih dahulu di `/reset-password`.
- **Sidebar Kiri:** Berisi tiga kelompok menu (**REPORTING**, **TOOLS**, **SYSTEM**) dan dapat dilipat (*collapse*) menjadi mode ikon ringkas (64px) untuk memperluas area tabel Master Timeline.
- **Peran & Akses:**
  - **Management Viewer:** Akses baca penuh ke seluruh laporan dan ekspor, tanpa tombol edit/hapus/sync.
  - **Project Manager:** Dapat mengelola Master Timeline dan Push Notification Report serta menjalankan sinkronisasi manual. Impor Excel pada workspace Supabase tersedia untuk Administrator.
  - **Administrator:** Akses penuh termasuk konfigurasi integrasi, User Management, pengaturan workspace, dan migrasi data.

---

## 2. Dashboard

Halaman **Dashboard** (`/overview`) memisahkan secara jelas dua mode tampilan:

- **Project Health & Operations (Produksi / Klaarin):** Ringkasan operasional deterministik (tanpa AI) dengan filter periode (`Daily`, `Weekly W1–W4`, `Monthly`, `Custom` dalam `Asia/Jakarta`), tim, proyek, assignee, serta jendela deadline (`Today`, `3`, `7`, `14` hari):
  - **KPI Manajemen & Kesegaran Data:** Menampilkan status sinkronisasi terkini, proyek aktif, *At Risk / Needs Attention*, *Task Completion*, *Overdue / Due Soon*, jam aktual tertaut kapasitas, dan progres target bulanan `70%`.
  - **Project Health Table & Drawer:** Mengklasifikasikan kesehatan proyek secara transparan (`On Track`, `Needs Attention`, `At Risk`, `Completed`, `On Hold`, `Data Unavailable`) beserta alasan, tombol rincian proyek, dan tautan ke Master Timeline maupun Klaarin.
  - **Requires Attention & Antrean Deadline:** Memprioritaskan task terlambat (ketika `deadline < hari ini WIB`), deadline mendekat, dan task review/blocked yang belum diperbarui (*Last Updated / Stale Activity*), serta jam kerja aktual per proyek termasuk proyek eksternal yang belum dipetakan.
- **Baseline Executive Summary (Excel & Manual):** Mode laporan baseline historis dari Master Timeline dan manual dataset tetap dapat dipilih terpisah, lengkap dengan tombol ekspor Excel (`FynFlow_Project_Workload_*.xlsx`).

---

## 3. Master Timeline & Impor Excel

Halaman **Master Timeline** (`/timeline`) adalah inti pelaporan portofolio FynFlow dengan bucket mingguan tetap berbasis `Asia/Jakarta` (WIB):
- `W1`: tanggal 1–7 · `W2`: tanggal 8–14 · `W3`: tanggal 15–21 · `W4`: tanggal 22–akhir bulan.

### Membaca Hierarki 3 Tingkat

1. **Project Header** (bar merah primer penuh): Memisahkan setiap proyek; klik panah untuk meluaskan/melipat proyek, atau klik ikon `+` untuk menambah aktivitas baru.
2. **Activity Group Header** (latar abu-abu lembut): Mengelompokkan aktivitas sejenis di dalam proyek.
3. **Individual Activity**: Baris aktivitas individual beserta kolom **STATUS**, **NOTES** (ikon `+` untuk menambah atau ikon buku catatan untuk pratinjau/edit catatan rich-text), dan sel-sel mingguan (`W1`–`W4`) / bulanan.

### Mengedit Sel & Manual Override

- Klik sel minggu/bulan untuk membuka **Activity Details Drawer**.
- Anda dapat menambah entri manual, mengubah angka pelaporan (*Manual Override*), atau mengunci sel.
- **Penting:** Menggunakan *Manual Override* hanya mengubah angka pelaporan sel tanpa merusak data sumber asli dan tanpa memengaruhi Team Workload. Anda selalu dapat mengembalikan angka asli melalui tombol **Reset to Source Data**.

### Impor & Ekspor Excel

- **Impor Excel:** Klik **Import Excel** dan unggah workbook format Master Timeline (`.xlsx`). FynFlow akan memvalidasi struktur, menampilkan pratinjau proyek/grup/aktivitas yang akan diimpor, mempertahankan hierarki, status, catatan, legacy Excel notes, dan threaded comments.
- **Ekspor Excel:** Klik **Export Excel** untuk mengunduh file `FynFlow_Weekly_Timeline_*.xlsx` atau `FynFlow_Monthly_Timeline_*.xlsx`.

### Penghapusan Massal Hierarkis (Tindakan Destruktif)

1. Klik ikon tempat sampah (**Delete Activities**) pada header kolom `PROJECT / ACTIVITY` lalu konfirmasi dialog peringatan awal untuk masuk ke **Delete Mode**.
2. Centang checkbox pada level **Project**, **Activity Group**, maupun **Individual Activity** (checkbox induk mendukung status *indeterminate* jika hanya sebagian anak yang dipilih).
3. Klik **Delete (N)** pada header tabel untuk membuka dialog konfirmasi 2 tahap:
   - Dialog menampilkan jumlah proyek, grup, aktivitas, entri, dan catatan yang terdampak.
   - Menghapus **Project** dari Master Timeline hanya menyembunyikannya dari timeline (`inMasterTimeline = false`) sambil mempertahankan master data proyek, alias, dan konfigurasi integrasi di Settings.
   - **Perlindungan Data:** Jika item terpilih memiliki data terlindungi (*Klaarin tasks*, *time entries*, *manual overrides*, atau entri *manual*), dialog menampilkan alasan pemblokir dan tombol **Delete Permanently** dinonaktifkan sehingga data tidak pernah terhapus diam-diam.

---

## 4. Team Workload

Halaman **Team Workload** (`/workload`) menyediakan dua sumber tampilan yang dipisahkan secara tegas:

- **Klaarin Operational Workload (Produksi / Supabase):** Mengkonsumsi direktori tim, log waktu aktual terdeduplikasi, snapshot workload asli Klaarin, dan hari libur nasional (`Asia/Jakarta`) untuk periode **Daily**, **Weekly (`W1–W4`)**, **Monthly**, maupun **Custom**.
  - Memisahkan secara ketat jam aktual final (tanpa timer berjalan), estimasi beban kerja, dan kapasitas efektif harian/bulanan.
  - Memantau target utilisasi bulanan default **70%** (*Target Achieved*, *On Track*, *Behind Target Pace*, *No Logged Activity*, *Data Unavailable*, *Unavailable*) dengan *cutoff* progres berjalan (*month-to-date*) agar awal bulan tidak memicu peringatan palsu.
  - Administrator dapat menyesuaikan persentase target di **Settings → Capacity** atau kontrol **Target** di halaman Team Workload tanpa mengubah konfigurasi Klaarin.
  - Filter proyek membandingkan kontribusi jam proyek terpilih terhadap total kapasitas penuh anggota.
- **Historical Manual Baseline:** Laporan kapasitas lintas proyek berbasis input manual dan baseline Excel tetap tersedia secara terpisah tanpa tercampur dengan metrik live Klaarin.
- Klik baris anggota tim pada salah satu tampilan untuk membuka drawer rincian harian, proyek, dan daftar task terkait.

---

## 5. Push Notification Report

Halaman **Tools → Push Notification Report** (`/tools/push-notification-report`):

1. Pilih periode bulan (`YYYY-MM`).
2. Masukkan atau tempel (*Paste*) data performa push notification (nama notifikasi, jumlah terkirim, dan jumlah klik).
3. FynFlow otomatis menghitung peringkat **Top 3** dan **Bottom 3 Notifications** berdasarkan klik.
4. Klik tombol ekspor untuk mengunduh visual peringkat dalam format PNG siap presentasi.

---

## 6. Email Marketing Report

Halaman **Tools → Email Marketing Report** (`/tools/email-marketing-report`):

1. **Sinkronisasi:** Klik **Sync Now** di pojok kanan atas untuk menarik statistik terbaru dari Mailjet pada periode yang dipilih (atau *All Months*).
2. **Filter & Pencarian:** Gunakan pemilih bulan (`November 2026` / `All Months`) dan kotak pencarian yang terintegrasi di atas tabel.
3. **Pratinjau & Ekspor Tunggal:**
   - Klik baris kampanye untuk membuka halaman **Campaign Details** (4 KPI, pratinjau email asli Desktop/Mobile, dan tabel 10 metrik).
   - Klik **Report Preview** untuk melihat slide laporan 16:9 yang sudah dipotong rapi sampai tombol CTA utama.
   - Klik **Export Report** untuk memilih **Full Report PNG**, **Email Creative PNG**, **Statistics Table PNG**, atau **PowerPoint Slide (`.pptx`)**.
4. **Batch Export:** Centang beberapa kampanye pada tabel daftar, lalu klik **Export Selected** untuk mengunduh **PNG Reports (`.zip`)** atau dek **PowerPoint (`.pptx`)** gabungan.

---

## 7. Integration Center

Halaman **System → Integration** (`/integration`) dibagi menjadi dua kartu penyedia yang dapat dipilih:

- **Klaarin (Project Management):** Berisi 5 tab (*Projects*, *Mapping Rules*, *Unmapped Tasks*, *Sync History*, *Settings*) untuk memetakan proyek, mengatur aturan mapping, menangani Unmapped Tasks, dan mengelola jadwal sinkronisasi 09:00 WIB.
- **Mailjet (Email Marketing):** Berisi dua bagian ringkas (*Connection Credentials* dan *Synchronization*) untuk menyimpan/memperbarui kredensial terenkripsi, memutus koneksi, dan menjalankan sinkronisasi manual.

---

## 8. User Management (Khusus Administrator)

Halaman **System → User Management** (`/users`):

- **Undang Pengguna Baru:** Klik tombol undang, masukkan email, nama lengkap, dan peran (*Administrator*, *Project Manager*, atau *Management Viewer*). Sistem mengirim email undangan via Supabase Admin API.
- **Ubah Peran / Nonaktifkan Akun:** Ubah peran atau ubah status menjadi **Deactivated** untuk mencabut akses pengguna secara langsung (pengguna yang dinonaktifkan segera dikeluarkan dari sesi aktifnya).

---

## 9. Settings, Backup & Tema

Halaman **System → Settings** (`/settings`):

- **Appearance:** Beralih antara **Light** (default pengguna baru), **Dark** (neutral charcoal), atau **System**, serta mengatur kepadatan sidebar.
- **Working Capacity & Holidays:** Mengatur jam kerja harian (default 7 jam) dan daftar hari libur nasional yang dipakai langsung oleh perhitungan Team Workload.
- **Activity Statuses & Master Data:** Menambah/mengubah warna status aktivitas, proyek, dan anggota tim.
- **Workspace Backup & Migration (Administrator):** Mengunduh backup JSON lokal (`FynFlow_Backup_YYYY-MM-DD.json`), dan memigrasikan dataset timeline dari backup terpilih ke Supabase dengan konfirmasi.
