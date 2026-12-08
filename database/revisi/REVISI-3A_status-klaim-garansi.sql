-- REVISI 3A: Tambahan status alur klaim garansi.
-- Jalankan SENDIRI terlebih dahulu di Supabase SQL Editor.
-- Setelah berhasil, baru jalankan REVISI-3B_alur-klaim-garansi.sql.

alter type public.ticket_status add value if not exists 'menunggu_verifikasi_cs';
alter type public.ticket_status add value if not exists 'menunggu_kelengkapan_data';
alter type public.ticket_status add value if not exists 'menunggu_unit_diserahkan';
alter type public.ticket_status add value if not exists 'pemeriksaan_awal';
alter type public.ticket_status add value if not exists 'pemeriksaan_lanjutan';
alter type public.ticket_status add value if not exists 'menunggu_persetujuan_customer';
alter type public.ticket_status add value if not exists 'sedang_diperbaiki';
alter type public.ticket_status add value if not exists 'pengujian_hasil';
alter type public.ticket_status add value if not exists 'siap_diambil';
alter type public.ticket_status add value if not exists 'dibatalkan';

-- Tambahkan peran Teknisi agar penanganan teknis terpisah dari Customer Service.
alter type public.app_role add value if not exists 'technician';
