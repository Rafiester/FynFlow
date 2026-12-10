# Checklist Deployment & Panduan Maintenance — FynFlow

Dokumen ini menyediakan checklist verifikasi sebelum dan sesudah go-live produksi, serta prosedur operasional pemeliharaan berkala untuk **FynFlow**.

## Daftar Isi

- [1. Checklist Deployment Produksi](#1-checklist-deployment-produksi)
- [2. Prosedur Backup & Recovery](#2-prosedur-backup--recovery)
- [3. Prosedur Migrasi Database di Produksi](#3-prosedur-migrasi-database-di-produksi)
- [4. Rotasi Kredensial & Kunci Enkripsi](#4-rotasi-kredensial--kunci-enkripsi)
- [5. Pembaruan Dependensi Berkala](#5-pembaruan-dependensi-berkala)
- [6. Prosedur Rollback Deployment](#6-prosedur-rollback-deployment)

---

## 1. Checklist Deployment Produksi

Gunakan checklist berikut setiap kali menyiapkan lingkungan produksi baru atau rilis besar:

### Database & Supabase
- [ ] Project Supabase produksi dibuat di region optimal (disarankan `ap-southeast-1` / Singapore).
- [ ] Seluruh **migrasi SQL** di `supabase/migrations/` telah diterapkan secara berurutan (`npx supabase db push`).
- [ ] Verifikasi query `pg_tables` mengonfirmasi `rowsecurity = true` pada **seluruh tabel** di skema `public`.
- [ ] Akun Administrator awal telah dibuat di Supabase Auth dan didaftarkan di `public.user_profiles` (`role = 'administrator'`, `status = 'active'`).
- [ ] Pendaftaran publik (**Allow new users to sign up**) telah dimatikan (`OFF`) di **Authentication → Providers → Email**.

### Environment Variables & Keamanan
- [ ] `NEXT_PUBLIC_APP_URL="https://<domain-produksi>"` sesuai dengan domain HTTPS produksi.
- [ ] `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, dan `SUPABASE_SECRET_KEY` (server-only) sudah diisi pada host produksi.
- [ ] `MAILJET_CREDENTIAL_ENCRYPTION_KEY` (32-byte base64 dari `openssl rand -base64 32`) sudah dibuat, dipasang pada host produksi, dan di-backup ke Password Manager perusahaan.
- [ ] Tidak ada rahasia yang diawali `NEXT_PUBLIC_` dan tidak ada `.env.local` yang ikut ter-commit.

### Autentikasi, Domain & HTTPS
- [ ] Domain kustom (jika ada) terverifikasi pada host dengan sertifikat HTTPS aktif.
- [ ] **Site URL** dan **Redirect URLs** (`/auth/callback`, `/auth/confirm`, `/reset-password`) di Supabase Auth cocok dengan domain produksi.
- [ ] Uji login Administrator, undangan user baru (`User Management`), dan pembatasan akses `management_viewer` berhasil.

### Integrasi & Ekspor
- [ ] **Klaarin:** Cek tab *Projects*, *Mapping Rules*, *Unmapped Tasks*, *Sync History*, dan *Settings* (jadwal 09:00 WIB tercatat; pahami status Mock Mode saat ini).
- [ ] **Mailjet:** Uji *Test Connection* → *Save Integration* di **Integration Center → Mailjet**, pastikan indikator *Credentials stored encrypted at rest* tampil.
- [ ] **Mailjet Sync:** Jalankan **Sync Now** manual pada satu bulan, verifikasi progress bar muncul saat aktif dan menghilang otomatis setelah selesai disertai toast.
- [ ] **Ekspor Laporan:** Uji **Report Preview** (crop CTA), **Full Report PNG**, **PowerPoint (`.pptx`)**, **Batch ZIP**, serta **Export Excel** pada Master Timeline.
- [ ] **Altare Runtime:** Verifikasi penyimpanan snapshot setelah redeploy dan progres SSE saat sinkronisasi Mailjet.

---

## 2. Prosedur Backup & Recovery

### Lokasi dan kepemilikan data

Di lokal, server Node membaca `workspace/dataset.json` (skema 2). ID proyek menghubungkan grup, aktivitas, sel Excel, pemetaan, dan override. Isi sel asli, warna, utas komentar, periode, dan identitas sumber tersimpan bersama entri. Impor Excel yang telah dikonfirmasi memiliki baseline. Edit pengguna, catatan, tautan tugas, pengurutan, visibilitas dan override tetap dapat disimpan. Sinkronisasi integrasi tidak memiliki hak mengganti baseline.

`WORKSPACE_DATA_DIR` memilih direktori persisten absolut yang sudah ada. Untuk instalasi lama, tanpa variabel ini server tetap memakai `.local/` jika ada penyimpanan lama. Instalasi lokal baru menggunakan `~/.local/share/reporting-workspace/v1/`. Laporan push baru memakai `push-notifications/v1/YYYY-MM.json`. Statistik kampanye dan cache kreatif memakai `mailjet/`. Identitas teknis dan AAD enkripsi lama tetap berlaku setelah perubahan merek.

### Backup, pemulihan dan pemindahan direktori

1. Hentikan pengeditan dan sinkronisasi selama pengambilan salinan. Di **Settings → Data & Backup → Export Workspace Backup**, unduh JSON ke lokasi privat di luar Git. Periksa `createdAt`, `schemaVersion`, `counts`, hubungan proyek–grup–aktivitas, `pushReports` dan `mailjet`. Ekspor memuat pengaturan workspace, statistik serta periode laporan. Preferensi tampilan perangkat, kredensial, cache HTML kreatif, akun Auth dan kunci enkripsi berada di luar cakupan ekspor ini.
2. Untuk salinan fisik lengkap, hentikan server lokal lalu salin direktori yang ada berikut dengan izin aslinya: `workspace/`, `push-notifications/`, `backups/`, `mailjet/` dan `mailjet-credentials/`. Simpan `mailjet-keys/v1.key` terpisah di penyimpanan rahasia. Direktori privat menggunakan izin 0700, berkas privat 0600. Catat dan bandingkan SHA-256 setiap berkas sumber dan salinannya. Jangan menaruh seluruh checkout atau `.env.local` di dalam backup JSON.
3. Untuk menguji pemulihan JSON, jalankan `node scripts/restore-workspace.mjs /path/backup.json /path/direktori-baru`. Direktori induk harus sudah ada. Perintah membuat tujuan baru, memverifikasi hitungan dan membaca ulang berkas. Tujuan yang sudah ada ditolak. Snapshot pra-impor hanya memulihkan dataset timeline. Untuk membuka kampanye terenkripsi dari salinan fisik, pasang kembali pasangan record dan kunci asli dengan izin privat. Simpan sumber lama sampai verifikasi selesai.
4. Uji salinan melalui checkout terpisah dengan `WORKSPACE_DATA_DIR` menunjuk ke salinan. Jalankan `npm run dev`, periksa proyek, ID, periode, warna, komentar, pemetaan, pengaturan dan jumlah laporan. Ulangi setelah restart. Ganti konfigurasi aktif hanya setelah pemilik menyetujui hasil. Jika direktori lama masih berisi data, pemilihan lokasi yang kehilangan komponen lama ditolak.
5. Untuk penggantian Excel, unggah dan periksa pratinjau, pilihan proyek/alias, periode dan dampak. Server membaca ulang workbook dan memeriksa revisi saat konfirmasi. Backend filesystem menyimpan snapshot di `backups/` dengan rename atomik. Setelah proses lokal terputus, periksa salinan terakhir. Hapus direktori kunci `*.lock` yang tertinggal hanya setelah memastikan seluruh penulis berhenti.

### Snapshot impor Excel di Supabase Storage

- Administrator aktif melakukan Merge dan Replace. Server menyimpan snapshot JSON di bucket privat `workspace-snapshots` dengan path `v1/default/excel-import/<operation-id>.json`. Proyek Supabase memisahkan workspace produksi dan staging. Snapshot berisi dataset pelaporan pra-impor, waktu pembuatan, ID operasi, revisi workspace dan impor, mode, proyek dan periode, hitungan record, serta checksum SHA-256. Akun Auth, data Mailjet dan laporan Push Notifications dikelola pada penyimpanan masing-masing. Kredensial dan kunci enkripsi tidak dimasukkan ke snapshot.
- Server membaca ulang dan memverifikasi snapshot sebelum RPC. Percobaan ulang dengan workbook, opsi dan revisi yang sama menggunakan path yang sama tanpa menimpa objek. Jika snapshot gagal, periksa konfigurasi bucket. Jika revisi berubah, tinjau ulang workbook. Jika hasil RPC tidak dapat diverifikasi, cocokkan ID operasi dengan `public.import_batches.id` sebelum mengulang.
- Unduh melalui **Download verified recovery snapshot** setelah impor, atau buka `/api/workspace/backup?operation=<operation-id>` saat masuk sebagai Administrator. ID batch impor hosted adalah ID operasi. Untuk operasi yang belum selesai, Administrator proyek dapat menemukan ID operasi di bucket. Aplikasi tidak menerbitkan URL Storage publik atau bertanda tangan.
- Simpan hasil unduhan di lokasi privat dan jalankan `node scripts/restore-workspace.mjs /path/snapshot.json /path/direktori-baru`. Perintah memverifikasi checksum dan hitungan sebelum menulis salinan lokal baru. Uji salinan pada workspace terisolasi. Pemulihan ke produksi memerlukan prosedur perubahan tersendiri.
- Pantau ukuran bucket dan kapasitas Storage. Setiap operasi dengan revisi atau opsi berbeda dapat menambah satu salinan dataset. Semua snapshot, termasuk operasi yang gagal setelah snapshot dibuat, disimpan tanpa penghapusan otomatis. Untuk retensi manual, sepakati jangka simpan sesuai kebutuhan audit, pertahankan snapshot terakhir yang telah diuji untuk pemulihan, dan arsipkan serta verifikasi checksum sebelum menghapus snapshot lama yang disetujui.

### Supabase dan VPS Altare.gg

Produksi memerlukan `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, serta `SUPABASE_SECRET_KEY` (atau `SUPABASE_SERVICE_ROLE_KEY` server-only untuk operasi administratif). Atur `NEXT_PUBLIC_APP_URL` dan URL callback Auth sesuai domain. Mailjet memerlukan `MAILJET_CREDENTIAL_ENCRYPTION_KEY` base64 32 byte. Pertahankan kunci dan versi lama dalam pengelola rahasia saat rotasi. Kunci baru tidak dapat mendekripsi ciphertext lama.

Sediakan volume persisten terpisah dari direktori rilis dan `.next`; pasang volume tersebut ke `WORKSPACE_DATA_DIR` untuk snapshot pra-impor dan pra-migrasi. Gunakan akun layanan dengan akses terbatas. Saat memakai kontainer, mount volume ke lokasi yang sama setiap kali kontainer diganti. Berkas lokal pengembangan tidak menjadi sumber data produksi. Setelah rebuild atau restart, produksi membaca Supabase; tanpa konfigurasi valid akses workspace ditutup.

Sebelum berpindah lingkungan, ekspor pada server lokal. Uji seluruh migrasi SQL pada staging. Sebagai administrator aktif pilih backup JSON lewat **Migrate Local Data to Supabase**, periksa hitungan lalu konfirmasi. Snapshot sumber dan tujuan dibuat di volume persisten. RPC mempertahankan ID, membandingkan kolom yang dipetakan, melewati baris identik, dan membatalkan transaksi jika ID atau data bertentangan. Verifikasi ekspor tujuan dan hubungan antar-record sebelum beralih. Workspace kosong memerlukan tindakan eksplisit. Statistik Mailjet, cache kreatif, kredensial, dan laporan push mempunyai penyimpanan tersendiri; migrasi timeline tidak memindahkannya ke tabel produksi.

Satu proyek Supabase melayani satu workspace organisasi (`default`). Lakukan uji login, peran, RLS, pemulihan database dan konfigurasi volume pada staging sebelum go-live. Backup database lengkap juga diperlukan untuk akun, histori integrasi dan cache kreatif. Salinan pada satu disk melindungi dari salah impor, tetapi kerusakan disk memerlukan salinan independen.

---

## 3. Prosedur Migrasi Database di Produksi

1. Selalu uji migrasi baru pada project Supabase **staging/preview** terlebih dahulu.
2. Ambil backup database produksi sebelum menerapkan migrasi.
3. Terapkan migrasi menggunakan Supabase CLI:
   ```bash
   npx supabase db push
   npx supabase migration list
   ```
4. Verifikasi RLS aktif pada setiap tabel baru yang dibuat.
5. Deploy pembaruan kode aplikasi ke Vercel Production setelah migrasi berhasil.

---

## 4. Rotasi Kredensial & Kunci Enkripsi

Disarankan melakukan rotasi secara berkala (misalnya setiap 6–12 bulan) atau segera saat terjadi pergantian personel kunci:

- **Rotasi `MAILJET_CREDENTIAL_ENCRYPTION_KEY`:** Ikuti prosedur tanpa downtime pada [docs/ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md#5-prosedur-rotasi-kunci-enkripsi) menggunakan `MAILJET_CREDENTIAL_ENCRYPTION_KEY_VERSION` dan `MAILJET_CREDENTIAL_ENCRYPTION_KEY_V<N>`.
- **Rotasi API Key Mailjet:** Buat/regenerasi key di Mailjet Dashboard, lalu perbarui melalui **Integration Center → Mailjet → Update Credentials**.
- **Rotasi `SUPABASE_SECRET_KEY`:** Buat kunci baru di **Supabase Dashboard → Project Settings → API Keys**, perbarui pada pengelola rahasia host, redeploy, lalu nonaktifkan kunci lama.
- **Pencabutan Akses Pengguna:** Segera ubah status pengguna menjadi **Deactivated** di **System → User Management** saat anggota tim berpindah peran atau keluar.

---

## 5. Pembaruan Dependensi Berkala

1. Periksa paket usang dan kerentanan keamanan secara rutin:
   ```bash
   npm outdated
   npm audit
   ```
2. Lakukan pembaruan patch/minor secara terukur pada branch terpisah, lalu validasi sebelum merge:
   ```bash
   npm run typecheck
   npm run lint
   npm run test
   npm run build
   ```
3. Uji deployment di staging sebelum merilis ke `main`.

---

## 6. Prosedur Rollback Deployment

### Rollback kode aplikasi di Altare

Pilih rilis atau digest image sebelumnya dan pertahankan domain, direktori data, rahasia, serta versi schema yang kompatibel. Uji kesehatan dan akses Supabase sebelum melanjutkan pengeditan. Lihat [Panduan Altare](ALTARE_DEPLOYMENT.md).

### Rollback Kode Aplikasi (Vercel)
1. Buka **Vercel Dashboard → Project → Deployments**.
2. Temukan deployment produksi terakhir yang stabil.
3. Klik menu `⋯` → **Promote to Production** (*Instant Rollback*).
4. Periksa kembali **Runtime Logs** untuk memastikan error berhenti.

### Catatan Rollback Database
- Karena migrasi PostgreSQL bersifat *forward-only*, hindari migrasi destruktif (`DROP COLUMN` / `DROP TABLE`) pada rilis yang sama dengan perubahan kode. Jika rollback skema terpaksa dilakukan, pulihkan dari backup database sebelum migrasi atau tulis migrasi kompensasi baru.
