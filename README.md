# Adrian Laptop Store — Sistem Informasi Penjualan, Inventory, Customer Service & Warranty

Aplikasi internal (bukan marketplace). Next.js 15 (App Router) + TypeScript + Tailwind + Supabase (PostgreSQL, Auth, RLS) di Vercel.

> **Status:** paket instalasi BARU (database Supabase kosong). Sintaks/logika perhitungan sudah diperiksa, tetapi **build penuh, SQL di PostgreSQL, dan uji di browser harus dijalankan Anda** — lihat `docs/TESTING.md`.

## Mulai cepat
1. Database: ikuti `database/PETUNJUK.md` (4 file SQL berurutan).
2. Deploy: ikuti `docs/DEPLOY.md` (GitHub → Vercel + 3 environment variable).

## Struktur
```
app/        halaman (login, dashboard, inventory, pos, sales, service, warranty, reports, settings, search, api)
components/ UI (Shell, ActionForm, PosClient, Charts, …)
lib/        env, db (retry terbatas), errors terpusat, permissions, konteks lokasi/role
database/   LANGKAH-1…4 (SQL siap tempel di Supabase) · PETUNJUK.md · tests/pos_test.sql · sumber-data/ (arsip daftar inventaris)
scripts/    bootstrap-admin.mjs (Super Admin pertama, alternatif dari SQL)
docs/       DEPLOY.md · TESTING.md
```

## Prinsip desain
- **Cabang & role di database, bukan di UI.** RLS memakai `user_branch_access` + role. Login saja tidak memberi akses.
- **Mutasi kritis = fungsi Postgres transaksional** (`create_sale`, `void_sale`, `return_sale_item`, `create_transfer`, `receive_transfer`, `adjust_stock`, `receive_unit`, …) dengan row lock. Unit berseri tidak bisa terjual dua kali (juga dijaga unique index parsial). Stok tidak bisa negatif (CHECK + validasi).
- **Satu lokasi (Cidodol):** aplikasi hanya melayani data operasional Cidodol. Tidak ada pilihan data demo atau cabang lain.
- **POS:** diskon & pajak dalam persen, dihitung ulang di database (round half-up ke rupiah). Harga selalu dari tabel `products`. Metode: Tunai, QRIS, Transfer Bank, Kartu Debit — non-tunai wajib diverifikasi kasir; `request_id` mencegah transaksi ganda. QRIS & rekening dikonfigurasi di Pengaturan (tidak ada data karangan).
- **Nomor seri:** `serial_number` (asli, unik, boleh kosong) dipisah dari `internal_asset_code` (`UNIT-CDL-000001`). Status: belum ada / belum diverifikasi / terverifikasi / sintetis demo. Tidak ada nomor seri karangan.
- **Error database tidak disamarkan jadi “kosong”**: query gagal → halaman error + tombol coba lagi; retry hanya untuk gangguan sementara (maks 2x), timeout 10 dtk; detail teknis hanya di log server.
- **Rahasia:** `SUPABASE_SERVICE_ROLE_KEY` hanya dibaca di server (`lib/supabase/admin.ts`, `server-only`). Tidak ada password default di kode.

## Role
Enam peran resmi (peran lama `inventory_staff` dan `hr` sudah dihapus; lihat `database/inventori/PETUNJUK-INVENTORI.md`).

| Role | Cakupan |
|---|---|
| `super_admin` | seluruh sistem, semua cabang, akun & peran, pengaturan; **menyetujui pengadaan** (CEO / pihak berwenang) |
| `branch_admin` (Admin/PIC Cabang) | mengawasi operasional cabang, mengajukan pengadaan, memverifikasi penerimaan, menyetujui barang keluar/penyesuaian/opname/spare part servis, transfer, laporan |
| `sales` (Sales Toko) | POS, melaporkan kebutuhan, menerima & memeriksa barang supplier, mencatat rusak/hilang/kebutuhan internal, stok opname (menghitung); **tidak** menyetujui input sendiri |
| `service_staff` | tiket servis, klaim garansi, estimasi, tagihan, pembayaran, administrasi pelanggan |
| `technician` | diagnosis, pengerjaan, spare part, pengajuan QC; tidak mengelola tagihan/pembayaran |
| `finance` | keuangan & laporan (baca pengadaan/penerimaan); **tidak** mengubah stok |

## Yang sengaja belum ditetapkan (butuh keputusan pemilik)
Harga beli/jual, tanggal masuk, pemasok, serial pabrikan, aturan masa garansi toko, batas diskon Sales (default 0%), batas stok minimal per produk. Semuanya kosong/“belum diverifikasi” sampai diisi di aplikasi — **tidak diisi dengan angka tebakan**.

## Revisi akun customer & pelacakan keluhan

Implementasi tambahan tersedia pada `app/register`, `app/customer`, dan `database/revisi`.

Sebelum deploy kode revisi, jalankan SQL sesuai urutan pada `database/revisi/PETUNJUK-REVISI-CUSTOMER.md`. Customer mendaftar sendiri, lalu menghubungkan tiket dari dashboard menggunakan nomor tiket dan nomor telepon yang dicatat oleh Customer Service. Tiket yang dibuat tanpa penanggung jawab otomatis berstatus `Menunggu Teknisi`.

## Revisi Portal Customer & Klaim Garansi

Panduan penerapan, urutan SQL, peran Teknisi, verifikasi pembelian, pemeriksaan fisik, dan pengujian ada di:

- `database/revisi/PETUNJUK-REVISI-KLAIM-GARANSI.md`
- `database/revisi/REVISI-3A_status-klaim-garansi.sql`
- `database/revisi/REVISI-3B_alur-klaim-garansi.sql`

Jalankan SQL sesuai urutan pada panduan. Jangan menjalankan ulang skema database awal pada database produksi yang sudah berisi data.
