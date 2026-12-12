# Revisi Inventory, Pengadaan Barang, dan Role — Petunjuk

## Urutan menjalankan di Supabase (SQL Editor)
Jalankan **setelah** seluruh skrip lama (LANGKAH-1..4, PERBAIKAN, revisi/, servis/) sudah berhasil. Semua skrip aman diulang.

1. `database/inventori/INV-1_peran-dan-akses.sql` — perapian role, trigger pemblokir role lama, RLS, penyesuaian fungsi lama. Di akhir ada pemeriksaan otomatis: jika masih ada referensi `inventory_staff`/`hr` di fungsi atau kebijakan RLS, skrip **gagal** dan tidak ada yang tersimpan. Hasil akhirnya berupa daftar akun yang perlu Anda tinjau.
2. `database/inventori/INV-2_pengadaan.sql` — tabel & fungsi pengadaan, penerimaan, supplier.
3. `database/inventori/INV-3_keluar-opname-sparepart.sql` — pengajuan barang keluar, alur opname, konfirmasi spare part servis.
4. (Opsional, di database UJI/staging, bukan produksi) `database/inventori/tests/inv_test.sql` — berjalan dalam satu transaksi lalu di-ROLLBACK; sukses bila tampil `SEMUA TES INVENTORI LULUS`.
5. Deploy kode aplikasi ke Vercel (setelah SQL berhasil; kode baru memerlukan fungsi baru).

## Dampak migration (tidak ada yang destruktif)
- Tidak ada `DROP TABLE`, `DELETE`, atau `TRUNCATE`. Akun, profil, riwayat, dan data stok lama tetap.
- Akun `inventory_staff` → diubah menjadi `sales` (hak paling kecil) dan **ditandai** di tabel `role_migration_flags` + audit log. Tinjau di halaman User Management (muncul banner kuning); ubah ke Admin/PIC bila tugas aslinya memverifikasi/menyetujui.
- Akun `hr` → **tidak diberi akses baru**. Peran tetap `hr` di database, tetapi aplikasi menolak masuk dengan pesan “peran sudah tidak digunakan” dan RLS tidak mengizinkan membaca data toko. Tetapkan peran pengganti atau nonaktifkan akun.
- Nilai enum `inventory_staff` dan `hr` **tetap ada** di tipe `app_role` karena PostgreSQL tidak punya `DROP VALUE`; menghapusnya berarti membuat ulang tipe, berisiko merusak kebijakan/fungsi. Penugasan baru ke dua nilai itu diblokir trigger (`role_deprecated`). Penghapusan fisik hanya layak setelah semua akun dipindah, dan perlu dijalankan terpisah dengan backup.
- `issue_stock` dicabut dari role `authenticated` (hanya bisa dipanggil lewat persetujuan `stockout_decide`).
- Kolom/tabel baru bersifat tambahan: `suppliers`, `procurement_orders(+_items)`, `goods_receipts(+_items)`, `stock_out_requests`, `role_migration_flags`; kolom baru di `inventory_units` (supplier_id, receipt_item_id), `stock_opnames` (submitted_by/at, review_note; status `submitted`), `service_repair_parts` (stock_status dst.). Baris spare part lama otomatis berstatus `none` dan **tidak** mengurangi stok.

## Alur dan siapa yang berwenang
| Tahap | Pelaku | Fungsi DB |
|---|---|---|
| Lapor kebutuhan | Sales / PIC | `proc_report_need` |
| Pengajuan | PIC (Super Admin) | `proc_submit` |
| Persetujuan | **Super Admin** (CEO/pihak berwenang) | `proc_decide` |
| Pesan ke supplier (supplier, no. PO, harga modal) | PIC | `proc_order` |
| Info pengiriman / kedatangan | PIC | `proc_ship`, `proc_arrive` |
| Periksa & input barang diterima | Sales | `receipt_start`, `receipt_save`, `receipt_submit` |
| Verifikasi → **stok bertambah** | PIC (bukan penginput) | `receipt_verify` |
| Rusak / hilang / internal | Sales ajukan, PIC setujui (bukan pengaju) | `stockout_request`, `stockout_decide` |
| Opname | Sales hitung & kirim, PIC setujui | `opname_save/submit`, `opname_confirm/return` |
| Spare part servis | Teknisi catat, PIC konfirmasi → stok berkurang sekali | `part_use_decide` |
| Transfer | PIC cabang asal kirim, PIC cabang tujuan terima | `request/dispatch/receive_transfer` |

Stok hanya berubah di `receipt_verify`, `stockout_decide`, `opname_confirm`, `part_use_decide`, POS, dan transfer; semuanya menulis riwayat stok dan audit log dalam satu transaksi.

## Asumsi yang perlu Anda konfirmasi (tidak saya karang sendiri; mudah diubah)
1. **“CEO atau pihak berwenang” = `super_admin`.** Tidak ada role CEO di daftar enam role, jadi akun CEO harus berperan Super Admin. Ubah di `proc_decide` bila ada pihak lain.
2. **Pemetaan `inventory_staff` → `sales`** sebagai default hak terkecil; Anda yang menentukan akun mana yang seharusnya `branch_admin`.
3. **Penerimaan langsung lama** (tab Transaksi Stok › Barang Masuk, impor, penyesuaian manual) dipertahankan hanya untuk PIC/Super Admin dan tercatat audit (mis. saldo awal). Sales tidak lagi bisa menambah stok tanpa verifikasi.
4. **Konfirmasi spare part servis oleh PIC.** Spesifikasi hanya menyebut “setelah dikonfirmasi”; bila CS yang seharusnya mengonfirmasi, ubah daftar peran di `part_use_decide`.
5. **Transfer antarcabang** dikerjakan PIC kedua cabang (Sales hanya melihat).
6. **Super Admin dikecualikan dari larangan menyetujui data sendiri** (agar owner tunggal tidak buntu); tindakannya tercatat dengan penanda `self` di audit log. PIC dan Sales tidak dikecualikan.
7. **Dokumen pesanan** disimpan sebagai nomor referensi (PO, surat jalan, faktur supplier); belum ada unggah berkas.
8. Fungsi pembayaran/tagihan servis lama masih mengizinkan `sales` dan `service_staff` (kasir). Tidak saya ubah karena di luar lingkup dan menjaga alur CS/Garansi; teknisi memang tidak punya akses tagihan.
9. Hanya satu cabang aktif (Cidodol): isolasi lintas cabang sudah diuji dengan cabang uji kedua, tetapi transfer nyata baru relevan saat cabang kedua ada.

## Langkah manual di Supabase
1. Jalankan INV-1 → INV-2 → INV-3 (urutan di atas); baca hasil tabel di akhir INV-1.
2. Buka User Management: tinjau banner akun peran lama; tetapkan peran akun `hr` yang tersisa; pastikan akun CEO berperan Super Admin.
3. Tambahkan supplier di Inventaris › Pengadaan Barang.
4. Jalankan satu alur uji di staging (laporan kebutuhan sampai verifikasi) sebelum dipakai di produksi.
5. Opsional: setelah semua akun dipindah dan Anda yakin, hapus fisik nilai enum lama dengan prosedur terpisah (backup dulu).
