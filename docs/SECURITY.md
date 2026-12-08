# Panduan Keamanan — FynFlow

Dokumen ini menjelaskan kontrol keamanan yang diterapkan pada **FynFlow**, hasil audit file terlacak Git, serta checklist keamanan untuk lingkungan produksi.

## Daftar Isi

- [1. Autentikasi & Manajemen Sesi](#1-autentikasi--manajemen-sesi)
- [2. Otorisasi & Matriks Peran (RBAC)](#2-otorisasi--matriks-peran-rbac)
- [3. Isolasi Data & Row Level Security (RLS)](#3-isolasi-data--row-level-security-rls)
- [4. Enkripsi Kredensial Server-Side (AES-256-GCM)](#4-enkripsi-kredensial-server-side-aes-256-gcm)
- [5. Isolasi HTML Email Creative & Proteksi Tracking / SSRF](#5-isolasi-html-email-creative--proteksi-tracking--ssrf)
- [6. Keamanan Repository & Manajemen Rahasia](#6-keamanan-repository--manajemen-rahasia)
- [7. Perlindungan API Request](#7-perlindungan-api-request)
- [8. Backup, Recovery & Checklist Keamanan Produksi](#8-backup-recovery--checklist-keamanan-produksi)

---

## 1. Autentikasi & Manajemen Sesi

- FynFlow menggunakan **Supabase Auth** dengan sesi berbasis HTTP cookie (`@supabase/ssr`).
- Setiap request halaman melewati `src/proxy.ts` yang memvalidasi sesi ke server Auth melalui `supabase.auth.getUser()` (bukan sekadar membaca cookie lokal atau `getSession()`).
- Setelah sesi valid, server memeriksa tabel otoritatif `public.user_profiles`. Jika profil tidak ditemukan atau `status = 'deactivated'`, sesi segera dihentikan (`signOut()`) dan pengguna diarahkan ke `/login?error=deactivated`.
- Pendaftaran mandiri publik harus **dinonaktifkan** di Supabase Auth; penambahan pengguna baru dilakukan melalui undangan oleh Administrator (`POST /api/admin/users`).

---

## 2. Otorisasi & Matriks Peran (RBAC)

Peran dikontrol di sisi server melalui `public.user_profiles.role` (bukan `user_metadata` yang bisa diubah klien) dan divalidasi kembali di API route maupun kebijakan RLS database:

| Kemampuan | `administrator` | `project_manager` | `management_viewer` |
|---|---|---|---|
| Melihat Dashboard, Master Timeline, Team Workload, Tools | Ya | Ya | Ya |
| Edit Master Timeline, Notes, Impor Excel, Hapus Hierarki, Push Report | Ya | Ya | Tidak |
| Memicu Sync Manual (Klaarin Mock & Mailjet Sync Now) | Ya | Ya | Tidak |
| Mengonfigurasi Integrasi (Klaarin Mapping & Kredensial Mailjet) | Ya | Tidak | Tidak |
| Mengelola Pengguna (`User Management` / `/api/admin/users`) | Ya | Tidak | Tidak |
| Migrasi Data Lokal ke Supabase (`/api/workspace/migrate`) | Ya | Tidak | Tidak |

---

## 3. Isolasi Data & Row Level Security (RLS)

- **Seluruh tabel** pada skema `public` mengaktifkan `ROW LEVEL SECURITY`.
- Fungsi pengecekan peran berada di skema non-ekspos `app_security` sehingga tidak dapat dipanggil langsung sebagai endpoint RPC publik.
- **Proteksi Khusus Kredensial:** Tabel `public.mailjet_connection` mencabut hak akses dari `anon` dan `authenticated`; hanya server Next.js menggunakan `SUPABASE_SECRET_KEY` yang dapat mengakses baris kredensial terenkripsi.
- **Isolasi Scope Akun Mailjet:** Kampanye dan cache kreatif terikat pada `account_scope` (`SHA-256` dari API key) sehingga pergantian akun Mailjet tidak mencampurkan data antar-akun.

---

## 4. Enkripsi Kredensial Server-Side (AES-256-GCM)

Detail implementasi di `src/services/mailjet/credentials.ts`:

- Kredensial API Mailjet dienkripsi menggunakan **AES-256-GCM** dengan IV acak 12 byte per operasi penyimpanan dan Auth Tag 16 byte.
- AAD (*Additional Authenticated Data*) mengikat ciphertext ke versi kunci dan scope akun (`pm-cortex:mailjet:v<ver>:default:<scope>`), mencegah pemindahan atau pemalsuan ciphertext antar-scope.
- Kredensial plaintext **tidak pernah** dikirim kembali ke klien — antarmuka hanya menampilkan indikator masked (`••••••••`) serta status *Credentials stored encrypted at rest on the server*.
- Pada mode lokal tanpa Supabase, penyimpanan di `.local/mailjet-keys/v1.key` dan `.local/mailjet-credentials/connection.json` memakai izin file ketat (`0o600` file, `0o700` direktori, `O_NOFOLLOW`) untuk mencegah kebocoran symlink/user lain.

---

## 5. Isolasi HTML Email Creative & Proteksi Tracking / SSRF

Menampilkan email pemasaran HTML mentah berisiko memicu XSS, memicu *tracking pixel* (mengubah metrik Open Rate Mailjet secara tidak sengaja!), atau serangan SSRF. FynFlow menerapkan pertahanan berlapis pada `src/services/mailjet/creative-html.ts` dan `creative-images.ts`:

1. **Sanitasi AST (`parse5`):** Hanya tag XHTML dan atribut presentasi yang masuk daftar allowlist yang dipertahankan. Seluruh `<script>`, `<form>`, `<iframe>`, event handler (`on*`), CSS `@import`, dan CSS `url(...)` dihapus.
2. **Content Security Policy (CSP) Ketat di Dokumen Kreatif:**
   ```text
   default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'
   ```
   Browser tidak dapat melakukan satu pun request jaringan keluar dari pratinjau kreatif.
3. **Isolasi Iframe:** Pratinjau dirender di dalam `<iframe sandbox="" referrerPolicy="no-referrer">` tanpa `allow-scripts` maupun `allow-same-origin` (khusus saat *capture* offscreen di `capture-creative.ts`, `preventCaptureRequests()` memastikan seluruh sumber non-`data:image/*` dibersihkan sebelum `html2canvas` berjalan).
4. **Proteksi Tracking Pixel & SSRF pada Proxy Gambar Server:**
   - Server hanya mengizinkan pengambilan gambar statis dari host terverifikasi `https://*.mjt.lu` dengan path `/img2/...` atau `/tplimg/...` tanpa query string (`!url.search`) — seluruh *open tracking pixel* dan URL eksternal pihak ketiga diblokir.
   - Sebelum mengunduh gambar, server melakukan resolusi DNS IPv4 dan memverifikasi setiap alamat IP dengan `ipaddr.js` harus bertipe `unicast` publik (memblokir `127.0.0.1`, RFC1918 private networks, dan link-local metadata cloud seperti `169.254.169.254`).
   - Setiap gambar divalidasi berdasarkan *magic bytes* (`PNG`, `JPEG`, `GIF`, `WEBP`), dibatasi maksimum `1,5 MB` per gambar, `32` aset, dan `4 MB` total embedded payload.

---

## 6. Keamanan Repository & Manajemen Rahasia

### Hasil Audit `.gitignore` dan File Terlacak Git

Pemeriksaan terhadap `.gitignore` dan `git ls-files` pada repository saat ini mengonfirmasi:
- `.env`, `.env.local`, `.env.*.local`, `.local/`, `*.pem`, `*.xlsx`, `*.xls`, `*.csv`, `*.dump`, `*.bak`, `backups/`, dan `private-data/` telah terdaftar di `.gitignore`.
- Hanya `.env.example` (berisi placeholder aman) yang terlacak di Git — **tidak ditemukan** file `.env.local`, kunci privat, atau dump database yang terlacak di repository.
- Tidak ditemukan rahasia berawalan `NEXT_PUBLIC_` untuk `SUPABASE_SECRET_KEY`, `MAILJET_CREDENTIAL_ENCRYPTION_KEY`, maupun token integrasi.

---

## 7. Perlindungan API Request

- Validasi skema payload dengan **Zod** pada seluruh API route (`mailjetActionSchema`, `integrationConfigSchema`, dll.).
- Validasi `Content-Type: application/json` (`415 Unsupported Media Type`) pada endpoint mutasi seperti `POST /api/workspace/mailjet`.
- Header `Cache-Control: no-store` pada seluruh respons API Mailjet dan data sensitif.
- Validasi ketat ID kampanye (`/^[1-9]\d{0,29}$/`) dan periode (`YYYY-MM`) untuk mencegah injection maupun abuse parameter.
- Next.js `poweredByHeader: false` aktif di `next.config.ts`.

---

## 8. Backup, Recovery & Checklist Keamanan Produksi

- [ ] Public Sign-Up di Supabase Auth berstatus **OFF**.
- [ ] Seluruh tabel di skema `public` berstatus `rowsecurity = true`.
- [ ] `SUPABASE_SECRET_KEY` dan `MAILJET_CREDENTIAL_ENCRYPTION_KEY` hanya disimpan di server environment (Vercel Production), bukan `NEXT_PUBLIC_*`.
- [ ] Salinan kunci enkripsi tersimpan aman di Password Manager perusahaan.
- [ ] Backup otomatis harian PostgreSQL di Supabase aktif (atau ekspor berkala via `pg_dump` / JSON backup dari Settings).
- [ ] Akun karyawan yang keluar segera diubah menjadi **Deactivated** melalui **User Management**.
- [ ] Repository GitHub disetel ke **Private** dan memiliki perlindungan branch pada `main`.
