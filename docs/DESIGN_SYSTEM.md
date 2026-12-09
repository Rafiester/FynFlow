# Sistem Desain FynFlow

FynFlow adalah ruang kerja untuk pelaporan proyek, kapasitas tim, dan integrasi data. Identitas **Less Chaos. More Flow.** diterapkan melalui hierarki yang jelas, kontrol yang konsisten, dan tata letak yang padat tetapi mudah dipindai. Gunakan ikon Lucide dan merek FynFlow yang sudah tersedia. Pertahankan label antarmuka dalam bahasa Inggris.

## Fondasi dan token

Definisi utama berada di [design-tokens.css](../src/app/design-tokens.css). [globals.css](../src/app/globals.css) memetakan token ke utilitas Tailwind dan konvensi shadcn/ui yang sudah digunakan proyek. Komponen menggunakan utilitas semantik seperti `bg-card`, `text-muted-foreground`, dan `border-input`.

| Lapisan | Contoh | Penggunaan |
| --- | --- | --- |
| Primitif | `--palette-red-600`, `--space-16`, `--corner-control` | Warna dan dimensi dasar yang dipetakan ke token semantik. |
| Semantik | `--background`, `--foreground`, `--link`, `--ring`, `--status-warning-foreground` | Peran yang konsisten di seluruh tema. |
| Komponen | `--sidebar-accent`, `--field-border`, `--table-header`, `--dialog-surface` | Pemetaan peran untuk komponen yang memakai konteks visual tersendiri. |

Gunakan warna dasar melalui token semantik. Tambahkan peran baru jika komponen memang memerlukan makna atau perilaku yang berbeda pada kedua tema. Gunakan `data-preview-theme` pada contoh tema yang bersarang. Tema aplikasi diterapkan pada elemen HTML dan mengatur `color-scheme` untuk kontrol bawaan peramban.

### Warna dan tema

| Peran | Light | Dark |
| --- | --- | --- |
| Kanvas | `#FFFFFF` | `#18181B` |
| Permukaan sekunder | `#FAFAFA` | `#202024` |
| Permukaan panel dan overlay | `#FFFFFF` | `#27272A` |
| Permukaan saat diarahkan | `#E4E4E7` | `#34343B` |
| Batas standar | `#E4E4E7` | `#3F3F46` |
| Batas kontrol input | `#71717A` | `#71717A` |
| Teks utama | `#18181B` | `#FAFAFA` |
| Teks sekunder | `#52525B` | `#D4D4D8` |
| Teks pendukung pada kanvas | `#71717A` | `#A1A1AA` |
| Tautan | `#1D4ED8` | `#93C5FD` |
| Fokus | `#2563EB` | `#93C5FD` |

Merah merek `#EF4444` digunakan untuk identitas dan penanda navigasi. Aksi utama menggunakan `#DC2626` dengan teks putih, lalu `#B91C1C` saat diarahkan atau ditekan. Latar proyek menggunakan merah lembut. Tombol konfirmasi destruktif memakai warna bahaya yang lebih gelap, verba eksplisit, dan konteks tindakan.

Palet `success`, `warning`, `danger`, `info`, `neutral`, dan `discovery` masing-masing memiliki token `foreground`, `surface`, `border`, `icon`, dan `hover` pada setiap tema. Gunakan peran tersebut bersama teks atau ikon bermakna. Gunakan `text-muted-foreground` untuk teks kecil yang tampil di atas permukaan halus atau berulang.

Rasio berikut dihitung dari nilai warna token dengan rumus luminansi relatif WCAG. Target yang digunakan adalah 4,5:1 untuk teks biasa dan 3:1 untuk indikator fokus, batas input, dan ikon bermakna.

| Pasangan yang diukur | Light | Dark |
| --- | --- | --- |
| Teks utama pada kanvas | 17,72:1 | 16,97:1 |
| Teks sekunder pada panel | 7,73:1 | 10,08:1 |
| Teks kecil pada permukaan halus | 5,24:1 | 5,81:1 |
| Teks putih pada aksi utama | 4,83:1 | 4,83:1 |
| Teks putih pada aksi destruktif | 8,31:1 | 8,31:1 |
| Fokus pada permukaan overlay | 5,17:1 | 8,26:1 |
| Batas input terhadap kanvas | 4,83:1 | 3,67:1 |
| Batas input terhadap panel | 4,83:1 | 3,08:1 |
| Rasio terendah teks pada latar status dan hover | 6,15:1 | 8,41:1 |
| Rasio terendah ikon pada latar status dan hover | 4,42:1 | 6,44:1 |

## Tipografi, jarak, dan tata letak

Gunakan Geist Sans untuk antarmuka dan Geist Mono untuk kode atau pengenal teknis. Tambahkan `tabular-nums` pada angka yang dibaca berdampingan, seperti persentase dan durasi.

| Peran | Ukuran dan tinggi baris | Bobot |
| --- | --- | --- |
| Judul halaman besar | 28 / 36 px | 600 |
| Judul halaman | 24 / 32 px | 600 |
| Judul bagian | 20 / 28 px | 600 |
| Subjudul | 16 / 24 px | 600 |
| Judul komponen | 14 / 20 px | 600 |
| Isi dan label | 14 / 20 px | 400 / 500 |
| Tabel | 13 / 20 px | 400 |
| Teks pendukung | 12 / 16 px | 400 |
| Metadata teknis | 12–13 px | 400 / 500 |

Skala jarak dasar dalam piksel adalah 0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64, dan 80. Token disimpan dalam satuan `rem`. Gunakan `px-gutter` untuk jarak tepi 16 px pada ponsel, 24 px pada tablet dan laptop, serta 32 px pada layar lebar. Jarak antarseksi umumnya 24 px. Gunakan 16 px antarkelompok formulir dan 8 px untuk kontrol terkait.

Tinggi navigasi atas 56 px, kontrol standar 36 px, kontrol padat 32 px, dan baris tabel standar sekitar 40 px. Biarkan kontrol dan judul membungkus pada ruang sempit. Gunakan seluruh lebar area kerja untuk Master Timeline dan Team Workload. Letakkan gulir horizontal pada kontainer tabel yang diberi label sehingga alat bantu dan pengguna papan ketik dapat menemukannya.

### Batas, radius, dan elevasi

Gunakan batas standar 1 px dan indikator fokus 2 px. Pakai sudut 0 px pada sel tabel, 4 px pada label status, 6 px pada kontrol, 8 px pada panel, dan 12 px pada dialog. Radius penuh digunakan untuk avatar, sakelar, dan bentuk melingkar.

Kanvas memakai `--background`, bagian cekung memakai `--muted`, panel memakai `--card`, dan overlay memakai `--popover` atau `--dialog-surface`. Gunakan bayangan overlay pada dialog, menu, tooltip, dan panel yang menutupi konten. Kelompok metrik dan tabel dapat memakai batas serta pembatas baris untuk membentuk hierarki.

## Komponen

| Pola | Implementasi dan penggunaan |
| --- | --- |
| Aksi | `Button` memakai `default` untuk aksi utama, `secondary` atau `outline` untuk aksi pendamping, dan `ghost` untuk aksi ringan. Gunakan `destructive-outline` pada pemicu tindakan berbahaya dan `destructive` pada konfirmasi. Prop `loading` menampilkan spinner, menandai kesibukan, dan mencegah pengiriman ganda. |
| Ikon | Gunakan 16 px pada kontrol padat, 18 px untuk navigasi, 20 px untuk kontrol besar, dan 24 px untuk umpan balik utama. `IconButton` menyediakan nama aksesibel dan tooltip. Tandai ikon dekoratif dengan `aria-hidden`. |
| Formulir | Gunakan `Input`, `SearchInput`, `Textarea`, `NativeSelect`, dan `Select` berbasis Radix. `Input type="date"` memakai pemilih tanggal peramban. Checkbox dan radio native memakai aksen tema serta label yang dapat diklik. `Switch` digunakan untuk pengaturan aktif atau nonaktif. Hubungkan kesalahan ke input melalui `aria-invalid` dan `aria-describedby`. |
| Navigasi | `AppShell` mempertahankan kelompok Reporting, Tools, dan System. Tautan aktif memakai `aria-current`. `Tabs` menyediakan asosiasi panel dan navigasi panah. Klik atau Enter mengaktifkan tab yang mengubah rute atau membuka konfirmasi. |
| Data | `DataTable` menyediakan caption aksesibel dan angka tabular. `TableViewport` memberi ruang gulir yang dapat difokuskan. `SortableTableHeader` digunakan pada kolom yang dapat diurutkan, dengan `aria-sort` pada kolom aktif. Hierarki Timeline memakai tabel native dan tombol ekspansi dengan `aria-expanded`. |
| Umpan balik | Gunakan `Badge` untuk status singkat, `SectionMessage` untuk informasi kontekstual, `Toast` untuk hasil aksi singkat, dan `Skeleton` ketika susunan konten diketahui. Halaman laporan memakai `ReportEmptyState` untuk data yang belum tersedia. |
| Overlay | Gunakan `Dialog` untuk formulir dan konfirmasi, `SheetContent` untuk rincian, `DropdownMenu` untuk daftar perintah, dan `Popover` untuk kontrol interaktif seperti pemilih bulan. Berikan judul dialog, deskripsi jika perlu, dan aksi yang jelas. |
| Metrik | Gunakan `ReportMetricCard` pada laporan yang memerlukan angka ringkas. Beri nama metrik dan satuan yang mudah dipindai. Gunakan tooltip bila rumus perlu diterangkan. |

Jalankan `npm run dev` dan buka `/design-system` untuk memeriksa komponen bersama dalam kedua tema. Halaman tersebut memakai contoh statis dan hanya dirender dalam mode pengembangan.

## Gerak dan aksesibilitas

Gunakan 125 ms untuk perubahan keadaan kontrol, 150 ms untuk masuknya popover, 180 ms untuk dialog, dan 200 ms untuk perubahan panel atau hierarki. Hormati `prefers-reduced-motion`. Tampilkan teks tahap dengan indikator tak tentu untuk operasi yang belum memiliki total. Tampilkan persentase ketika jumlah yang selesai dan total dapat diukur.

Berikan fokus yang terlihat pada semua tindakan. Gunakan urutan tab sesuai urutan baca, label terlihat untuk input, dan nama aksesibel untuk tombol ikon. Periksa akses melalui tautan Skip to main content, tombol panah untuk tab, tombol Escape pada overlay, serta pengembalian fokus setelah dialog ditutup. Pertahankan kontrol yang sering dipakai sekurang-kurangnya 24 × 24 px dan gunakan ukuran lebih besar ketika tata letak memungkinkan. Uji font yang diperbesar dan tampilan sekitar 320–390 px. Gunakan `role="status"` untuk informasi asinkron dan `role="alert"` untuk kesalahan yang perlu segera diumumkan.

## Pelaporan dan visualisasi

Gunakan label seri, legenda, atau nilai angka untuk menjelaskan makna warna. Angka kosong memakai tanda pisah atau teks ketersediaan yang sesuai. Padankan warna status aplikasi dengan makna status. Warna proyek, palet seri grafik, warna impor Excel, dan format ekspor mengikuti sumber masing-masing. Pertahankan judul komentar Timeline sebagaimana diterima dari sumbernya.

| Lakukan | Hindari |
| --- | --- |
| Gunakan `SectionMessage tone="danger"` untuk kegagalan formulir. | Mengulang kombinasi kelas warna khusus pada setiap halaman. |
| Gunakan tombol berlabel **Delete User** pada konfirmasi yang menjelaskan dampaknya. | Mengandalkan warna merah atau ikon saja untuk menjelaskan dampak. |
| Biarkan laporan lebar bergulir pada area tabel. | Memperkecil seluruh halaman dengan CSS `zoom`. |
| Pertahankan angka, warna sumber, dan komentar asli pada sel Excel. | Mengganti warna sel impor dengan palet status aplikasi. |

## Referensi

- Prinsip fondasi dan penamaan peran token. [Design System](https://atlassian.design/design-system), [Foundations](https://atlassian.design/foundations), [Design tokens](https://atlassian.design/foundations/tokens/design-tokens)
- Kontras, hierarki teks, skala jarak, dan penempatan konten. [Color](https://atlassian.design/foundations/color), [Typography](https://atlassian.design/foundations/typography), [Spacing](https://atlassian.design/foundations/spacing), [Grid](https://atlassian.design/foundations/grid)
- Tingkatan permukaan, pembatas, dan sudut. [Elevation](https://atlassian.design/foundations/elevation), [Border](https://atlassian.design/foundations/border), [Radius](https://atlassian.design/foundations/radius)
- Pola komponen dan navigasi modern. [Components](https://atlassian.design/components/), [Navigation system](https://atlassian.design/components/navigation-system/), [Layout usage](https://atlassian.design/components/navigation-system/layout/usage)
- Rujukan lisensi. Implementasi FynFlow memakai komponen lokal, Geist, dan Lucide. [Atlassian Design System License](https://atlassian.design/license/)
- Ambang kontras dan ukuran target. [Kontras teks](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [Kontras nonteks](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html), [Ukuran target](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
