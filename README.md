# FynFlow

**Less Chaos. More Flow.**

**FynFlow** *(sebelumnya PM Cortex)* adalah **Operational Intelligence Platform** internal untuk pemantauan portofolio proyek, pengelolaan beban kerja tim, analitik operasional, pelaporan kampanye, dan integrasi layanan dalam satu workspace terpadu.

> **Prinsip Zero-AI:** FynFlow beroperasi sepenuhnya tanpa AI, LLM, atau konten yang dihasilkan secara otomatis. Seluruh catatan timeline, pemetaan aktivitas, metrik beban kerja, dan laporan kampanye bersumber langsung dari data asli secara deterministik.

---

## Ringkasan Modul Utama

| Modul | Rute | Deskripsi |
|---|---|---|
| **Dashboard** | `/overview` | Ringkasan eksekutif proyek, distribusi aktivitas, metrik KPI, dan grafik beban kerja proyek. |
| **Master Timeline** | `/timeline` | Grid timeline mingguan (`W1`–`W4`) dan bulanan berbasis `Asia/Jakarta` (WIB), hierarki Project → Activity Group → Activity, rich-text notes, manual override terlindungi, impor Excel full-fidelity, ekspor Excel, serta bulk deletion hierarkis. |
| **Team Workload** | `/workload` | Heatmap dan grafik distribusi kapasitas anggota tim lintas proyek berbasis hari kerja aktual dan hari libur (jam estimasi vs aktual terpisah). |
| **Push Notification Report** | `/tools/push-notification-report` | Pencatatan performa push notification per periode, peringkat Top 3 & Bottom 3 berdasarkan klik, dan ekspor visual PNG. |
| **Email Marketing Report** | `/tools/email-marketing-report` | Sinkronisasi manual kampanye Mailjet, statistik 10 metrik, pratinjau email asli terisolasi, pratinjau laporan 16:9 berbasis crop CTA, serta ekspor PNG, ZIP batch, dan PowerPoint (`.pptx`) dengan tabel yang dapat diedit. |
| **Integration Center** | `/integration` | Pusat konfigurasi berbasis workspace terpisah untuk **Klaarin** (Project Management, tab Projects, Mapping Rules, Unmapped Tasks, Sync History, Settings) dan **Mailjet** (Email Marketing, kredensial terenkripsi, sinkronisasi manual). |
| **User Management** | `/users` | Manajemen pengguna berbasis peran (`administrator`, `project_manager`, `management_viewer`), undangan via Supabase Admin API, dan deaktivasi akun (*khusus Administrator*). |
| **Settings** | `/settings` | Pengaturan tema (Light / Dark / System), kapasitas kerja harian, hari libur, status aktivitas kustom, master data proyek/tim, backup lokal JSON, dan migrasi terkontrol dari LocalStorage ke Supabase. |

---

## Tech Stack

- **Framework & UI:** Next.js 16 (App Router, Turbopack), React 19, TypeScript (`strict: true`), Tailwind CSS v4, Radix UI / shadcn/ui, Lucide React, Geist & Geist Mono
- **State, Tabel & Visualisasi:** TanStack Query v5, TanStack Table v8, TanStack Virtual, Recharts, TipTap Rich Text Editor, Zod
- **Database & Auth:** Supabase PostgreSQL, Supabase Auth (`@supabase/ssr`), Row Level Security (RLS)
- **Integrasi & Ekspor:** ExcelJS, `parse5` & `saxes` (sanitasi HTML & parsing OOXML), `html2canvas`, `jszip`, `pptxgenjs`, Node.js `crypto` (AES-256-GCM)
- **Testing & Quality:** Vitest, ESLint 9, TypeScript Compiler (`tsc`)

---

## Persyaratan Sistem

- **Node.js:** v20 LTS atau v22 LTS (direkomendasikan v22.x)
- **Package Manager:** `npm` v10+ (repo menggunakan `package-lock.json`)
- **Git:** versi terbaru untuk macOS atau Windows
- **Opsional (Produksi / Shared Workspace):** Akun [Supabase](https://supabase.com), [Vercel](https://vercel.com), dan [Mailjet](https://www.mailjet.com)

---

## Quick Start (Pengembangan Lokal)

```bash
# 1. Clone repository
git clone <URL_REPOSITORY_ANDA>
cd pm_report

# 2. Instal dependensi
npm install

# 3. Salin template environment variables
cp .env.example .env.local

# 4. Jalankan server pengembangan (default: http://127.0.0.1:3000)
npm run dev
```

Buka `http://127.0.0.1:3000` (atau `http://localhost:3000`) di browser.

> **Mode Lokal Tanpa Supabase:** Jika `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` belum diisi di `.env.local`, FynFlow otomatis berjalan dalam **Local Demo / Mock Mode** dengan persistensi browser LocalStorage (dan penyimpanan kredensial Mailjet terenkripsi lokal di folder `.local/` khusus loopback development).

<details>
<summary><strong>Daftar Perintah NPM yang Tersedia</strong></summary>

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Menjalankan server pengembangan Next.js (`next dev --hostname 127.0.0.1`). |
| `npm run build` | Membangun bundle produksi Next.js (`next build`). |
| `npm run start` | Menjalankan hasil build produksi secara lokal (`next start`). |
| `npm run typecheck` | Memeriksa tipe TypeScript tanpa menghasilkan output (`tsc --noEmit`). |
| `npm run lint` | Menjalankan pemeriksaan ESLint pada seluruh kode (`eslint .`). |
| `npm run test` | Menjalankan unit test dengan Vitest (`vitest run`). |

</details>

---

## Gambaran Arsitektur

```mermaid
flowchart LR
  Browser["Browser (Next.js Client + Canvas/PPTX/ZIP Export)"] --> Proxy["Next.js Proxy / Auth Guard"]
  Proxy --> App["Next.js App Router & API Routes (Vercel Node.js Runtime)"]
  App --> Auth["Supabase Auth (Cookie SSR)"]
  App --> DB["Supabase PostgreSQL + RLS"]
  App --> MailjetAPI["Mailjet REST API v3 (Manual Sync)"]
  KlaarinSpec["Klaarin Sync (Mock Mode saat ini / Planned Edge Functions)"] -.-> DB
```

Penjelasan arsitektur lengkap beserta diagram alur autentikasi, enkripsi kredensial, sinkronisasi, dan ekspor tersedia di [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Ringkasan Deployment Produksi

Untuk menjalankan FynFlow di lingkungan produksi:

1. **Siapkan Supabase:** Buat project baru, jalankan seluruh **11 migrasi SQL** di `supabase/migrations/` secara berurutan, nonaktifkan public sign-up, atur Site URL & Redirect URLs, lalu buat akun Administrator pertama. Panduan langkah demi langkah: [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md).
2. **Siapkan Environment Variables & Kunci Enkripsi:** Buat kunci AES-256-GCM 32-byte (`openssl rand -base64 32`) untuk `MAILJET_CREDENTIAL_ENCRYPTION_KEY` serta isi kunci Supabase. Rincian lengkap: [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md).
3. **Deploy ke Vercel:** Hubungkan repository GitHub ke Vercel, isi seluruh environment variables, verifikasi timeout runtime untuk sinkronisasi Mailjet (`maxDuration = 300`), lalu perbarui Redirect URLs di Supabase. Panduan lengkap: [docs/VERCEL_DEPLOYMENT.md](docs/VERCEL_DEPLOYMENT.md).

---

## Navigasi Dokumentasi

| Dokumen | Fokus Bahasan |
|---|---|
| [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) | Instalasi lokal lengkap untuk macOS & Windows, mock mode, dan transisi ke Supabase. |
| [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md) | Referensi seluruh environment variable, generator kunci enkripsi, dan rotasi kunci. |
| [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) | Setup Supabase dari A sampai Z: project, 11 migrasi, Auth, RLS, Storage, dan Edge Functions/Cron. |
| [docs/VERCEL_DEPLOYMENT.md](docs/VERCEL_DEPLOYMENT.md) | Panduan deployment produksi ke Vercel, domain kustom, dan batasan runtime serverless. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Struktur direktori, arsitektur frontend/backend, API routes, dan diagram Mermaid. |
| [docs/DATABASE.md](docs/DATABASE.md) | Skema tabel PostgreSQL, relasi, fungsi RPC transaksional, dan kebijakan migrasi. |
| [docs/SECURITY.md](docs/SECURITY.md) | Autentikasi, otorisasi peran, RLS, enkripsi AES-256-GCM, isolasi iframe email, dan keamanan repo. |
| [docs/KLAARIN_INTEGRATION.md](docs/KLAARIN_INTEGRATION.md) | Pemetaan proyek, aturan mapping, Unmapped Tasks, jadwal 09:00 WIB, dan status Mock vs Produksi. |
| [docs/MAILJET_INTEGRATION.md](docs/MAILJET_INTEGRATION.md) | Kredensial terenkripsi, sinkronisasi manual, rumus 10 metrik, crop CTA, dan ekspor PNG/ZIP/PPTX. |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | Panduan operasional harian untuk Administrator, Project Manager, dan Management Viewer. |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Solusi praktis untuk 17+ skenario kendala lokal, Supabase, Mailjet, ekspor, dan Vercel. |
| [docs/MAINTENANCE.md](docs/MAINTENANCE.md) | Checklist go-live produksi, backup/recovery, rotasi kunci, update migrasi, dan rollback. |

---

## Ringkasan Keamanan

- **Autentikasi & Otorisasi Server-Side:** Validasi sesi melalui `supabase.auth.getUser()` di `src/proxy.ts` dan API routes, serta verifikasi status `active` dan peran dari tabel otoritatif `public.user_profiles`.
- **Row Level Security (RLS):** Aktif di seluruh tabel publik, dengan fungsi helper pada skema non-ekspos `app_security`. Kredensial Mailjet (`public.mailjet_connection`) diblokir sepenuhnya dari peran `anon` dan `authenticated`.
- **Enkripsi Kredensial Server-Side:** Kredensial Mailjet dienkripsi di server menggunakan **AES-256-GCM** dengan AAD terikat versi dan scope akun, serta tidak pernah dikirim balik dalam bentuk plaintext ke browser.
- **Proteksi Tracking & Isolasi Email Creative:** HTML kampanye Mailjet disanitasi menggunakan AST (`parse5`), dirender dalam `<iframe sandbox="" referrerPolicy="no-referrer">` dengan CSP ketat (`default-src 'none'; img-src data:`), dan hanya memuat gambar statis terverifikasi `*.mjt.lu` dengan proteksi SSRF (`ipaddr.js`).

Detail lengkap tersedia di [docs/SECURITY.md](docs/SECURITY.md).

---

## Batasan yang Diketahui (Known Limitations)

1. **Sinkronisasi Klaarin Saat Ini Berjalan dalam Mock Mode:** Antarmuka Integration Center, pemetaan proyek, aturan mapping, Unmapped Tasks, dan log sinkronisasi sudah tersedia penuh, namun koneksi API live Klaarin dan Supabase Edge Functions terjadwal (`klaarin-daily-sync` / `klaarin-sync-project`) masih berstatus rencana (*Phase 02+*).
2. **Batas Durasi Serverless di Vercel:** Endpoint `/api/workspace/mailjet` mengatur `maxDuration = 300` detik untuk sinkronisasi kampanye Mailjet dalam jumlah besar. Pada paket Vercel Hobby tanpa Fluid Compute, batas timeout fungsi lebih rendah (60 detik) sehingga sinkronisasi panjang bisa terhenti sementara dan perlu dilanjutkan dengan tombol *Reconnect progress* atau disinkronkan per bulan.
3. **Kreatif Email Historis Mailjet:** Mailjet tidak selalu menyediakan konten HTML/teks asli untuk seluruh kampanye lama atau kampanye tertentu; dalam kondisi tersebut FynFlow menampilkan status *unavailable* dan tetap mempertahankan statistik kampanye.
4. **Identitas Teknis Legacy (`pm-cortex`):** Beberapa identifier internal (seperti nama paket di `package.json`, nama file migrasi awal `202612070001_init_pm_cortex_schema.sql`, AAD enkripsi `pm-cortex:mailjet:...`, serta kunci `localStorage`) sengaja dipertahankan untuk menjaga kompatibilitas mundur terhadap data dan kredensial tersimpan.

---

## Lisensi

Repository ini bersifat **privat** (`"private": true` di `package.json`) dan saat ini tidak menyertakan file `LICENSE` publik. Hak penggunaan, distribusi, dan modifikasi tunduk pada kebijakan internal pemilik repository.
