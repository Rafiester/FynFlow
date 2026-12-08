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
- [ ] Seluruh **11 migrasi SQL** di `supabase/migrations/` telah diterapkan secara berurutan (`npx supabase db push`).
- [ ] Verifikasi query `pg_tables` mengonfirmasi `rowsecurity = true` pada **seluruh tabel** di skema `public`.
- [ ] Akun Administrator awal telah dibuat di Supabase Auth dan didaftarkan di `public.user_profiles` (`role = 'administrator'`, `status = 'active'`).
- [ ] Pendaftaran publik (**Allow new users to sign up**) telah dimatikan (`OFF`) di **Authentication → Providers → Email**.

### Environment Variables & Keamanan
- [ ] `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_APP_TIMEZONE="Asia/Jakarta"`, dan `NEXT_PUBLIC_APP_URL="https://<domain-produksi>"` sudah diisi di Vercel Production.
- [ ] `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, dan `SUPABASE_SECRET_KEY` (server-only) sudah diisi di Vercel Production.
- [ ] `MAILJET_CREDENTIAL_ENCRYPTION_KEY` (32-byte base64 dari `openssl rand -base64 32`) sudah dibuat, dipasang di Vercel Production, dan di-backup ke Password Manager perusahaan.
- [ ] Tidak ada rahasia yang diawali `NEXT_PUBLIC_` dan tidak ada `.env.local` yang ikut ter-commit.

### Autentikasi, Domain & HTTPS
- [ ] Domain kustom (jika ada) terverifikasi di Vercel dengan sertifikat HTTPS aktif.
- [ ] **Site URL** dan **Redirect URLs** (`/auth/callback`, `/auth/confirm`, `/reset-password`) di Supabase Auth cocok dengan domain produksi.
- [ ] Uji login Administrator, undangan user baru (`User Management`), dan pembatasan akses `management_viewer` berhasil.

### Integrasi & Ekspor
- [ ] **Klaarin:** Cek tab *Projects*, *Mapping Rules*, *Unmapped Tasks*, *Sync History*, dan *Settings* (jadwal 09:00 WIB tercatat; pahami status Mock Mode saat ini).
- [ ] **Mailjet:** Uji *Test Connection* → *Save Integration* di **Integration Center → Mailjet**, pastikan indikator *Credentials stored encrypted at rest* tampil.
- [ ] **Mailjet Sync:** Jalankan **Sync Now** manual pada satu bulan, verifikasi progress bar muncul saat aktif dan menghilang otomatis setelah selesai disertai toast.
- [ ] **Ekspor Laporan:** Uji **Report Preview** (crop CTA), **Full Report PNG**, **PowerPoint (`.pptx`)**, **Batch ZIP**, serta **Export Excel** pada Master Timeline.
- [ ] **Vercel Runtime:** Pastikan **Fluid Compute** aktif (atau paket Pro) untuk mendukung `maxDuration = 300` pada sinkronisasi Mailjet.

---

## 2. Prosedur Backup & Recovery

### Backup Database Supabase (Produksi)
1. **Backup Otomatis Supabase:** Pastikan fitur *Daily Backups* (atau *Point-in-Time Recovery* pada paket Pro/Team) aktif di **Supabase Dashboard → Database → Backups**.
2. **Backup Manual Sebelum Migrasi Besar:**
   ```bash
   # Menggunakan Supabase CLI (simpan di luar repository Git!)
   npx supabase db dump --linked -f ../fynflow_backup_$(date +%Y%m%d).sql
   ```
   > File `*.dump` dan `*.bak` diblokir oleh `.gitignore`, namun tetap simpan file dump di lokasi penyimpanan terenkripsi di luar folder repo.

### Backup Workspace JSON (Dari UI)
- Administrator dapat membuka **Settings → Workspace Backup & Migration → Export Local Backup (.json)** untuk mengunduh arsip JSON (`FynFlow_Backup_YYYY-MM-DD.json`) proyek, timeline, entri, override, dan pengaturan.

### Recovery
- **Pemulihan Database:** Pulihkan dari snapshot harian Supabase melalui **Database → Backups → Restore**.
- **Pemulihan Kredensial Mailjet:** Jika kunci enkripsi berubah, pasang kunci baru yang valid di Vercel lalu masukkan kembali API Key & Secret Key Mailjet melalui **Integration Center → Mailjet → Update Credentials** (seluruh data kampanye lama tetap tersimpan).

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
- **Rotasi `SUPABASE_SECRET_KEY`:** Buat kunci baru di **Supabase Dashboard → Project Settings → API Keys**, perbarui di Vercel Environment Variables, redeploy, lalu nonaktifkan kunci lama.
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
3. Uji Preview Deployment di Vercel sebelum merilis ke `main`.

---

## 6. Prosedur Rollback Deployment

### Rollback Kode Aplikasi (Vercel)
1. Buka **Vercel Dashboard → Project → Deployments**.
2. Temukan deployment produksi terakhir yang stabil.
3. Klik menu `⋯` → **Promote to Production** (*Instant Rollback*).
4. Periksa kembali **Runtime Logs** untuk memastikan error berhenti.

### Catatan Rollback Database
- Karena migrasi PostgreSQL bersifat *forward-only*, hindari migrasi destruktif (`DROP COLUMN` / `DROP TABLE`) pada rilis yang sama dengan perubahan kode. Jika rollback skema terpaksa dilakukan, pulihkan dari backup database sebelum migrasi atau tulis migrasi kompensasi baru.
