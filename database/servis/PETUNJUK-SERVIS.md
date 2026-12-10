# Petunjuk: Servis Umum, Klaim Garansi, Teknisi, Kasir

Untuk database Supabase yang **sudah berjalan** (LANGKAH-1..4, PERBAIKAN, dan REVISI sudah terpasang). Tidak ada data yang dihapus.

## Urutan menjalankan (SQL Editor, satu per satu, tunggu Success)
| Urutan | File | Catatan |
|---|---|---|
| 1 | `SERVIS-1_enum.sql` | **Run sendiri.** Menambah 4 status baru. |
| 2 | `SERVIS-2_skema.sql` | Tabel baru, kolom baru, RLS, bucket foto `service-photos` (privat), tabel transisi status. |
| 3 | `SERVIS-3_fungsi.sql` | Fungsi alur kerja. Juga memindahkan estimasi lama (satu angka) menjadi estimasi versi 1. |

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
