# Petunjuk: Servis Umum, Klaim Garansi, Teknisi, Kasir

Untuk database Supabase yang **sudah berjalan** (LANGKAH-1..4, PERBAIKAN, dan REVISI sudah terpasang). Tidak ada data yang dihapus.

## Urutan menjalankan (SQL Editor, satu per satu, tunggu Success)
| Urutan | File | Catatan |
|---|---|---|
| 1 | `SERVIS-1_enum.sql` | **Run sendiri.** Menambah 4 status baru. |
| 2 | `SERVIS-2_skema.sql` | Tabel baru, kolom baru, RLS, bucket foto `service-photos` (privat), tabel transisi status. |
| 3 | `SERVIS-3_fungsi.sql` | Fungsi alur kerja. Juga memindahkan estimasi lama (satu angka) menjadi estimasi versi 1. |
| 4 | `SERVIS-4_revisi-estimasi-pembayaran.sql` | **Revisi terbaru.** Estimasi langsung CS + validasi teknisi, pembayaran oleh CS (kembalian, konfirmasi manual, anti ganda), nomor struk, log cetak. Jalankan setelah 1-3 (tanpa mengulang SERVIS-1). |

Ketiganya aman dijalankan ulang. Peringatan "destructive operation" dari Supabase muncul karena kata `drop policy if exists`/`replace`; pilih **Run this query**.

## Pemeriksaan sesudah migration
```sql
select enumlabel from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='ticket_status' order by enumsortorder;  -- harus ada 4 status baru
select count(*) from service_status_transitions;                       -- 41
select id, public from storage.buckets where id='service-photos';      -- public = false
select polname from pg_policy where polrelid='service_tickets'::regclass;   -- ada tickets_sel_tech
select count(*) from service_estimates;                                -- = jumlah tiket lama yang punya paid_estimate
```

## Yang berubah pada perilaku lama (alasan teknis)
1. `staff_record_claim_diagnosis`, `staff_update_claim_progress`, `customer_decide_paid_service` kini menolak dengan `use_new_workflow`. Ketiganya membiarkan teknisi memutus garansi atau menutup tiket, yang bertentangan dengan aturan. Penggantinya: `svc_*` dan `customer_decide_estimate`.
2. Teknisi hanya melihat tiket yang ditugaskan kepadanya (atau antrean `menunggu_teknisi` yang belum diambil), pelanggan dan unit pada tiket itu saja. Dibuat sebagai policy RESTRICTIVE tambahan; policy lama tidak diubah.
3. Label `pemeriksaan_awal` menjadi "Pemeriksaan Awal" (diagnosis teknisi), bukan lagi pemeriksaan CS.

## Aturan penting yang ditegakkan di database
- Hanya CS/admin yang menetapkan keputusan garansi; teknisi hanya memberi rekomendasi.
- Tidak ada perbaikan berbayar sebelum persetujuan pelanggan tercatat; estimasi tambahan mengunci pekerjaan sampai diputuskan.
- Satu keputusan per estimasi (anti persetujuan ganda); estimasi lama dan nominalnya tidak pernah ditimpa.
- Hanya satu invoice aktif per tiket; nominal invoice berasal dari estimasi yang disetujui; pembayaran tidak boleh melebihi tagihan.
- Laptop tidak dapat diserahkan jika invoice belum lunas, kecuali admin dengan alasan pembebasan.
- Teknisi tidak dapat membuat invoice, mencatat pembayaran, mengirim estimasi, atau menyerahkan laptop.

## Pengujian otomatis
`tests/servis_test.sql` menguji 10 skenario wajib serta batas akses (RLS) di database uji. Jalankan hanya di database uji, bukan produksi.

## Batasan yang perlu diketahui
- Foto: maks. 4 foto per pengisian, total 4 MB (batas permintaan Vercel). Perlu `SUPABASE_SERVICE_ROLE_KEY` terisi di Vercel.
- Spare part dicatat pada tiket, **belum otomatis mengurangi stok** inventaris.
- Teknisi masih dapat membaca kolom `cost_price` pada unit yang terkait tiketnya (RLS tidak bisa membatasi kolom).
- Role Kasir memakai role `sales` yang sudah ada.


---
# Revisi: estimasi CS, pembayaran oleh CS, nota & struk (SERVIS-4)

## Alur baru
- **Estimasi langsung CS** (tab Estimasi): hanya untuk servis berbayar setelah laptop dicatat diterima. Estimasi langsung tersampaikan ke pelanggan dengan label *Menunggu Validasi Teknisi*. Tiket tetap diteruskan ke teknisi.
- **Validasi teknisi**: setelah mengisi diagnosis, teknisi memilih *Sesuai* atau *Tidak sesuai*. *Sesuai* + sudah disetujui pelanggan → perbaikan mulai. *Tidak sesuai* → teknisi membuat estimasi revisi (alasan wajib); estimasi CS ditandai *Direvisi* dan tetap tersimpan.
- **Perbaikan hanya jalan bila** estimasi disetujui pelanggan **dan** (bila dibuat CS) sudah divalidasi teknisi. Kerusakan tambahan (butuh alasan) menahan pekerjaan sampai diputuskan; yang ditolak tidak masuk tagihan.
- **Laptop mati total / sebab belum jelas**: CS cukup mencatat keluhan; teknisi mendiagnosis dan membuat estimasi; CS menyampaikan.
- **Pembayaran oleh CS** (menu *Tagihan & Pembayaran*): hanya setelah QC lulus. Tunai: uang diterima → kembalian dihitung. QRIS/Transfer/Debit: wajib nomor referensi dan centang konfirmasi manual (tidak ada integrasi payment gateway, jadi tidak ada klaim lunas otomatis). Role `sales` tetap boleh; reversal & pembatalan invoice tetap khusus admin.
- **Anti pembayaran ganda**: setiap form membawa ID permintaan unik; kirim ulang (klik dua kali) tidak membuat pembayaran baru. Total pembayaran tidak bisa melebihi tagihan.
- **Cetak**: *Nota servis* (`/print/servis/nota/<tiket>`) dan *Struk pembayaran* (`/print/servis/struk/<pembayaran>`), pilihan kertas 58/80 mm, pratinjau sama dengan hasil cetak. Cetak ulang memakai data asli dan hanya menambah catatan di log (tertulis *SALINAN*), tidak membuat transaksi baru.
- **Wawancara & dugaan awal CS** dicatat terpisah dari diagnosis teknisi. **Informasi garansi servis** (opsional) bisa diisi di tab Tagihan dan ikut tercetak.

## Pemeriksaan sesudah SERVIS-4
```sql
select count(*) from service_payments where receipt_no is null;                 -- harus 0
select column_name from information_schema.columns where table_name='service_estimates' and column_name in ('origin','validation_status');  -- 2 baris
select proname from pg_proc where proname in ('svc_cs_create_estimate','svc_validate_estimate','svc_log_print');  -- 3 baris
```

## Pengujian otomatis
`tests/servis_test.sql` lalu `tests/servis4_test.sql` (database uji saja).

## Batasan
- Kolom diskon pada invoice sudah ada dan tercetak bila > 0, tetapi belum ada layar untuk mengisinya (tagihan selalu mengikuti estimasi yang disetujui).
- Printer thermal diuji sebatas tata letak CSS 58/80 mm; cek hasil cetak di printer toko Anda dan atur "margin: none / skala 100%" di dialog cetak bila perlu.
- Estimasi CS yang sudah disetujui pelanggan tidak bisa diturunkan nominalnya oleh teknisi; selisih biaya tambahan lewat estimasi tambahan.


---

## SERVIS-5 — Revisi Tagihan & Pembayaran (PPN, draf invoice, cetak)

**Urutan:** jalankan `SERVIS-5_revisi-tagihan-ppn.sql` SESUDAH SERVIS-1..4 (satu kali eksekusi di SQL Editor). Aman dijalankan ulang; tidak ada data yang dihapus.

> **JANGAN menjalankan ulang `SERVIS-3_fungsi.sql` sesudah SERVIS-4/5.** File itu membuat ulang fungsi versi lama (termasuk `svc_record_payment` 4 argumen) dan menimpa fungsi baru. Bila terlanjur, jalankan SERVIS-4 lalu SERVIS-5 lagi.

**Bila tombol "Konfirmasi Pembayaran" menampilkan "Terjadi kesalahan pada server":** jalankan `CEK-DATABASE-SERVIS.sql` (hanya membaca). Baris yang bukan `OK` menunjukkan migration mana yang belum diterapkan. Pesan di aplikasi sekarang juga menampilkan kode singkat (mis. `PGRST202` = fungsi tidak ditemukan di database) dan log Vercel mencatat kode + pesan teknis.

**Alur baru:** Teknisi selesai & QC lulus → CS/Kasir *Buat invoice* (draf) → periksa/koreksi rincian (alasan wajib, tercatat) → *Terbitkan invoice* (PPN dihitung & di-snapshot, status Menunggu Pembayaran) → bayar tunai/QRIS/transfer (penuh atau DP) → struk per pembayaran → serah terima saat lunas.

**PPN:** Super Admin → Pengaturan → "PPN invoice servis". Dipungut hanya bila *PPN aktif* **dan** *perusahaan PKP*. Metode: DPP nilai lain (subtotal × 11/12, tarif 12% → efektif 11%) atau normal. Invoice yang sudah terbit tidak berubah bila pengaturan diganti. Invoice ini dokumen internal, bukan faktur pajak.

**Catatan QRIS/Transfer:** aplikasi tidak terhubung ke payment gateway/bank. Pembayaran non-tunai hanya tercatat bila petugas mengisi nomor referensi **dan** mencentang konfirmasi dana sudah masuk; memilih metode saja tidak pernah membuat pembayaran berhasil.

**Tes:** `tests/servis_test.sql` → `tests/servis4_test.sql` → `tests/servis5_test.sql` (berurutan, DB uji yang sama).
