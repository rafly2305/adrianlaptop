-- SERVIS-1: nilai status baru untuk alur Servis Umum, Garansi, Pembayaran.
-- WAJIB dijalankan SENDIRI (satu kali Run), sebelum SERVIS-2. Aman diulang (IF NOT EXISTS). Tidak mengubah/menghapus data.
alter type public.ticket_status add value if not exists 'menunggu_keputusan_garansi';
alter type public.ticket_status add value if not exists 'menunggu_pembayaran';
alter type public.ticket_status add value if not exists 'menunggu_pengambilan';
alter type public.ticket_status add value if not exists 'estimasi_ditolak';
