# Panduan Memulai Pengembangan Lokal — FynFlow

Panduan ini menjelaskan langkah demi langkah untuk menginstal, mengonfigurasi, dan menjalankan **FynFlow** secara lokal di **macOS** maupun **Windows** (tanpa memerlukan WSL).

## Daftar Isi

- [1. Prasyarat Perangkat Lunak](#1-prasyarat-perangkat-lunak)
- [2. Clone Repository & Instal Dependensi](#2-clone-repository--instal-dependensi)
- [3. Konfigurasi Environment Lokal](#3-konfigurasi-environment-lokal)
- [4. Menjalankan Server Pengembangan](#4-menjalankan-server-pengembangan)
- [5. Mode Operasi Lokal](#5-mode-operasi-lokal)
  - [5.1 Local Demo / Mock Mode (Tanpa Supabase)](#51-local-demo--mock-mode-tanpa-supabase)
  - [5.2 Local Development dengan Supabase](#52-local-development-dengan-supabase)
  - [5.3 Berpindah dari Data Lokal ke Supabase](#53-berpindah-dari-data-lokal-ke-supabase)
- [6. Persistensi Lokal & Enkripsi Kredensial Lokal](#6-persistensi-lokal--enkripsi-kredensial-lokal)
- [7. Daftar Perintah Pengembangan & Build](#7-daftar-perintah-pengembangan--build)
- [8. Kendala Startup yang Sering Terjadi](#8-kendala-startup-yang-sering-terjadi)

---

## 1. Prasyarat Perangkat Lunak

Pastikan perangkat Anda memiliki perangkat lunak berikut:

| Perangkat Lunak | Versi Minimum / Disarankan | Keterangan |
|---|---|---|
| **Node.js** | v20 LTS atau v22 LTS (disarankan v22.x) | Diperlukan untuk Next.js 16, React 19, dan modul `node:crypto` / `node:dns`. |
| **npm** | v10+ | Sudah termasuk dalam instalasi Node.js. Gunakan `npm` sesuai `package-lock.json`. |
| **Git** | v2.35+ | Untuk clone repository dan manajemen versi. |
| **OpenSSL** *(opsional)* | Tersedia bawaan di macOS & Git Bash Windows | Untuk membuat kunci enkripsi 32-byte (`openssl rand -base64 32`). Bisa digantikan perintah Node.js di Windows PowerShell. |

### Instalasi Node.js & Git

**macOS:**
```bash
# Menggunakan Homebrew (disarankan)
brew install node@22 git

# Verifikasi versi
node -v
npm -v
git --version
```

**Windows (PowerShell — tidak memerlukan WSL):**
```powershell
# Menggunakan winget
winget install OpenJS.NodeJS.LTS
winget install Git.Git

# Tutup lalu buka kembali PowerShell, kemudian verifikasi:
node -v
npm -v
git --version
```

---

## 2. Clone Repository & Instal Dependensi

```bash
git clone <URL_REPOSITORY_FYNFLOW>
cd pm_report
npm install
```

> **Catatan:** Folder repository maupun nama paket di `package.json` (`"name": "pm-cortex"`) masih menggunakan penamaan teknis awal untuk kompatibilitas. Jangan mengganti nama paket kecuali Anda juga menyelaraskan seluruh pipeline CI/CD internal.

---

## 3. Konfigurasi Environment Lokal

Salin template `.env.example` menjadi `.env.local`:

**macOS / Linux / Git Bash:**
```bash
cp .env.example .env.local
```

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env.local
```

File `.env.local` otomatis diabaikan oleh Git (terdaftar di `.gitignore`). Lihat referensi lengkap setiap variabel pada [docs/ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md).

---

## 4. Menjalankan Server Pengembangan

```bash
npm run dev
```

Perintah di atas menjalankan `next dev --hostname 127.0.0.1` pada port default `3000`.

Buka browser dan kunjungi:
- `http://127.0.0.1:3000` atau `http://localhost:3000`

Aplikasi akan mengarahkan root (`/`) ke `/overview` (atau `/login` jika Supabase Auth sudah aktif).

---

## 5. Mode Operasi Lokal

FynFlow mendeteksi konfigurasi Supabase secara otomatis melalui `getSupabaseBoundaryStatus()` (`src/lib/supabase/client.ts`):

### 5.1 Local Demo / Mock Mode (Tanpa Supabase)

Untuk mencoba seluruh antarmuka FynFlow dengan cepat tanpa membuat project Supabase:

1. Biarkan `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` kosong atau tetap berisi placeholder default (`your-project-ref.supabase.co` / `sb_publishable_replace_me`) di `.env.local`.
2. Opsional: atur nama tampilan lokal Anda:
   ```env
   NEXT_PUBLIC_LOCAL_USER_NAME="Nama Anda"
   ```
3. Jalankan `npm run dev`.

**Perilaku Local Demo / Mock Mode:**
- Login otomatis dilewati oleh `src/proxy.ts`; Anda masuk langsung sebagai workspace demo lokal dengan hak akses penuh untuk pengujian UI.
- Data Dashboard, Master Timeline, Team Workload, dan Settings disimpan di `localStorage` browser.
- Laporan Push Notification juga disimpan di `localStorage` browser.
- Untuk **Mailjet** pada loopback (`127.0.0.1` / `localhost`, hanya saat `NODE_ENV=development`), FynFlow menyediakan penyimpanan lokal terenkripsi di folder `.local/` (lihat Bagian 6).

### 5.2 Local Development dengan Supabase

Untuk menguji autentikasi nyata, multi-user RBAC, RLS, dan penyimpanan database bersama secara lokal:

1. Ikuti panduan setup Supabase terlebih dahulu di [docs/SUPABASE_SETUP.md](SUPABASE_SETUP.md).
2. Isi variabel berikut di `.env.local`:
   ```env
   NEXT_PUBLIC_APP_NAME="FynFlow"
   NEXT_PUBLIC_APP_TIMEZONE="Asia/Jakarta"
   NEXT_PUBLIC_APP_URL="http://localhost:3000"

   NEXT_PUBLIC_SUPABASE_URL="https://<project-ref>.supabase.co"
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
   SUPABASE_SECRET_KEY="sb_secret_..."
   MAILJET_CREDENTIAL_ENCRYPTION_KEY="<hasil-base64-32-byte>"
   ```
3. Restart server pengembangan (`Ctrl+C`, lalu jalankan ulang `npm run dev`).
4. Kunjungi `http://localhost:3000/login` dan masuk dengan akun Administrator yang sudah dibuat di Supabase.

### 5.3 Berpindah dari Data Lokal ke Supabase

Jika Anda sebelumnya sudah mencatat data di LocalStorage dan ingin memindahkannya ke Supabase tanpa kehilangan riwayat:

1. Aktifkan konfigurasi Supabase di `.env.local` dan masuk sebagai **Administrator**.
2. Buka **Settings → Workspace Backup & Migration**.
3. Klik **Export Local Backup (.json)** untuk menyimpan salinan offline (`FynFlow_Backup_YYYY-MM-DD.json`).
4. Klik **Migrate Local Data to Supabase** (memanggil `POST /api/workspace/migrate`).
   - Proses ini mempertahankan ID proyek, baris timeline, entri, komentar, dan manual override secara aman (`ignoreDuplicates: true`) tanpa menimpa data yang sudah ada di Supabase.
   - FynFlow **tidak pernah** mengunggah data demo lokal secara otomatis saat startup.

---

## 6. Persistensi Lokal & Enkripsi Kredensial Lokal

### Penyimpanan Browser (LocalStorage)

FynFlow mempertahankan beberapa kunci `localStorage` legacy berawalan `pm-cortex` agar preferensi pengguna dan data demo lokal tidak hilang:

| Kunci LocalStorage | Fungsi |
|---|---|
| `pm-cortex-ui-prefs-v1` | Preferensi tema (Light/Dark/System) dan kepadatan sidebar. |
| `pm-cortex-remember-email` | Menyimpan alamat email login jika opsi *Remember me* aktif. |
| `pm-cortex:dataset:v*` | Snapshot dataset demo lokal (proyek, timeline, workload, pengaturan). |
| `pm-cortex:push-notifications:v1:<period>` | Draf laporan Push Notification lokal per periode. |
| `pm-cortex:push-notifications:period:v1:<user>` | Periode aktif terakhir pada modul Push Notification Report. |

> **Penting:** Kredensial API Mailjet **tidak pernah** disimpan di `localStorage` browser.

### Penyimpanan Kredensial Mailjet Lokal Terenkripsi (`.local/`)

Saat menjalankan `npm run dev` di alamat loopback (`127.0.0.1` / `localhost`) **tanpa** Supabase, modul `src/services/mailjet/local-credentials.ts` menyimpan kredensial Mailjet secara server-side di dalam folder `.local/` (diabaikan oleh Git):

- `.local/mailjet-keys/v1.key` — Kunci acak 32-byte (`mode 0o600`, folder `0o700`) dibuat otomatis saat pertama kali menyimpan kredensial.
- `.local/mailjet-credentials/connection.json` — Envelope ciphertext **AES-256-GCM** beserta SHA-256 scope akun.
- `.local/mailjet-workspace/` — Snapshot kampanye dan cache kreatif lokal.

Alternatifnya, untuk pengujian cepat lokal tanpa menyimpan via UI, Anda dapat mengisi `MAILJET_API_KEY` dan `MAILJET_SECRET_KEY` langsung di `.env.local` (hanya dibaca pada mode loopback lokal).

> **Catatan Windows:** Pemeriksaan izin POSIX `0o077` pada `local-credentials.ts` berjalan mulus di macOS/Linux; pada beberapa konfigurasi filesystem Windows jika folder `.local/` mengalami penolakan izin, Anda dapat menggunakan Supabase lokal/hosted atau mengisi `MAILJET_API_KEY` & `MAILJET_SECRET_KEY` di `.env.local`.

---

## 7. Daftar Perintah Pengembangan & Build

| Perintah | Tujuan |
|---|---|
| `npm run dev` | Menjalankan server Next.js dev pada `127.0.0.1:3000`. |
| `npm run typecheck` | Memeriksa tipe TypeScript ketat (`tsc --noEmit`). |
| `npm run lint` | Menjalankan pemeriksaan ESLint (`eslint .`). |
| `npm run test` | Menjalankan seluruh unit test Vitest (`vitest run`). |
| `npm run build` | Memvalidasi kompilasi produksi Next.js (`next build`). |
| `npm run start` | Menjalankan hasil build produksi secara lokal (`next start`). |

---

## 8. Kendala Startup yang Sering Terjadi

| Gejala | Penyebab Umum | Solusi Cepat |
|---|---|---|
| `Another next dev server is already running` / port `3000` terpakai | Masih ada proses `next dev` berjalan di background. | Hentikan proses lama (`Ctrl+C` atau `kill <PID>`), atau jalankan `npx next dev --hostname 127.0.0.1 --port 3001`. |
| `npm install` gagal karena versi Node terlalu lama | Node.js di bawah v20. | Upgrade ke Node.js v20 LTS / v22 LTS lalu hapus `node_modules` dan jalankan `npm install` ulang. |
| Halaman langsung redirect ke `/login` padahal ingin mode demo | `.env.local` terisi URL/key Supabase sungguhan. | Kosongkan `NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` di `.env.local` lalu restart `npm run dev`. |
| Perubahan `.env.local` tidak berpengaruh | Next.js hanya membaca `.env.local` saat startup. | Hentikan server (`Ctrl+C`) dan jalankan ulang `npm run dev`. |

Untuk solusi kendala lainnya (migrasi, Mailjet, ekspor, Vercel), lihat [docs/TROUBLESHOOTING.md](TROUBLESHOOTING.md).

---

**Langkah Selanjutnya:** [docs/ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) → [docs/SUPABASE_SETUP.md](SUPABASE_SETUP.md)
