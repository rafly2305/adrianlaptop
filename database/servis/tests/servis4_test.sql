-- Tes revisi: estimasi langsung CS, validasi teknisi, pembayaran oleh CS, kembalian, anti pembayaran ganda, log cetak.
-- Jalankan SETELAH servis_test.sql di database uji yang sama (memakai helper schema tt dan pengguna uji).
\set ON_ERROR_STOP on
create temp table if not exists ctx4(k text primary key, v uuid);
create or replace function tt.c4(k text) returns uuid language sql stable as $$ select v from ctx4 where k = $1 $$;
grant all on ctx4 to public;
select set_config('tt.branch', (select id::text from branches where code='CDL'), false);
select set_config('tt.cust', (select id::text from customers where phone='0800000001'), false);

-- ===== Skenario 1 + 7 + 8 + 9: estimasi CS di hari penerimaan, validasi teknisi sesuai, setuju, QC, bayar tunai =====
select tt.as_user('cs');
insert into ctx4 select 'a', public.svc_create_walkin(current_setting('tt.branch')::uuid, jsonb_build_object('id', current_setting('tt.cust')), 'servis_berbayar',
  '{"origin":"pribadi","brand":"HP","model":"14s"}'::jsonb, null, 'Kerusakan laptop', 'Keyboard tidak berfungsi', '{"condition_notes":"Mulus"}'::jsonb, tt.id('tech1'));
select public.svc_set_cs_assessment(tt.c4('a'), 'Pelanggan menumpahkan air ke keyboard dua hari lalu');
insert into ctx4 select 'ea', public.svc_cs_create_estimate(tt.c4('a'), '[{"kind":"jasa","description":"Ganti keyboard","qty":1,"unit_price":100000},{"kind":"sparepart","description":"Keyboard 14s","qty":1,"unit_price":250000}]'::jsonb, 2, 'Estimasi awal');
select tt.eq((select status from service_estimates where id=tt.c4('ea')), 'terkirim', 'estimasi CS langsung terkirim');
select tt.eq((select validation_status from service_estimates where id=tt.c4('ea')), 'menunggu_validasi', 'menunggu validasi teknisi');
select tt.eq(tt.st(tt.c4('a')), 'menunggu_teknisi', 'status tiket tidak berubah');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_cs_create_estimate(%L, '[{"kind":"jasa","description":"x","qty":1,"unit_price":1}]'::jsonb, 1, null)$q$, tt.c4('a')), 'forbidden_role');
select tt.fails(format($q$select public.svc_validate_estimate(%L,'sesuai','sesuai pemeriksaan')$q$, tt.c4('ea')), 'wrong_status');
-- pelanggan setuju di toko sebelum teknisi memvalidasi: boleh, tetapi perbaikan belum boleh jalan
select tt.as_user('cs');
select public.svc_record_estimate_decision(tt.c4('ea'), true, 'Disetujui pemilik langsung di meja CS');
select tt.eq(tt.st(tt.c4('a')), 'menunggu_teknisi', 'disetujui tapi belum divalidasi: belum perbaikan');
select tt.as_user('tech1');
select public.svc_tech_start(tt.c4('a'));
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"ganti keyboard"}')$q$, tt.c4('a')), 'wrong_status');
select tt.fails(format($q$select public.svc_validate_estimate(%L,'sesuai','ok')$q$, tt.c4('ea')), 'diagnosis_required');
select public.svc_save_diagnosis(tt.c4('a'), '{"inspection_result":"Keyboard terkena cairan, korosi pada konektor"}'::jsonb, '[{"damage":"Keyboard korosi"}]'::jsonb);
select tt.fails(format($q$select public.svc_validate_estimate(%L,'sesuai','')$q$, tt.c4('ea')), 'invalid_note');
select public.svc_validate_estimate(tt.c4('ea'), 'sesuai', 'Kerusakan sesuai estimasi awal');
select tt.eq(tt.st(tt.c4('a')), 'sedang_diperbaiki', 'tervalidasi + disetujui -> perbaikan');
select tt.fails(format($q$select public.svc_validate_estimate(%L,'sesuai','lagi')$q$, tt.c4('ea')), 'estimate_not_ready');
-- Skenario 3 + 4: kerusakan tambahan 150rb disetujui
select public.svc_save_diagnosis(tt.c4('a'), '{"inspection_result":"Ada kerusakan lain: engsel patah"}'::jsonb, '[{"damage":"Engsel patah"}]'::jsonb);
select tt.fails(format($q$select public.svc_create_estimate(%L, '[{"kind":"jasa","description":"Engsel","qty":1,"unit_price":150000}]'::jsonb, 1, null, null, true)$q$, tt.c4('a')), 'reason_required');
insert into ctx4 select 'et', public.svc_create_estimate(tt.c4('a'), '[{"kind":"jasa","description":"Ganti engsel","qty":1,"unit_price":150000}]'::jsonb, 1, null, null, true, 'Engsel patah baru ditemukan saat pembongkaran');
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"tetap kerja"}')$q$, tt.c4('a')), 'work_locked');
select tt.as_user('cs');
select public.svc_send_estimate(tt.c4('et'));
select tt.as_user('cust');
select public.customer_decide_estimate(tt.c4('et'), true);
select tt.eq(tt.st(tt.c4('a')), 'sedang_diperbaiki', 'tambahan disetujui');
select tt.eq(public._svc_approved_total(tt.c4('a')), 500000::numeric, 'total 350rb + 150rb = 500rb');
select tt.as_user('tech1');
select public.svc_log_repair(tt.c4('a'), '{"action":"Ganti keyboard dan engsel"}'::jsonb, '[{"part_name":"Keyboard 14s","qty":1}]'::jsonb);
select public.svc_tech_status(tt.c4('a'), 'pengujian_hasil');
select public.svc_submit_qc(tt.c4('a'), '[{"key":"power_on","label":"Menyala","result":"lulus"},{"key":"main_complaint","label":"Keluhan utama","result":"lulus"}]'::jsonb);
-- Skenario 9/15: CS membuat tagihan & memproses tunai dengan kembalian; belum lunas -> belum bisa diserahkan
select tt.as_user('cs');
insert into ctx4 select 'inv', public.svc_create_invoice(tt.c4('a'));
select public.svc_issue_invoice(tt.c4('inv'));
select tt.eq((select total from service_invoices where id=tt.c4('inv')), 500000::numeric, 'tagihan = estimasi terakhir yang disetujui');
select tt.fails(format($q$select public.svc_handover(%L,'Budi')$q$, tt.c4('a')), 'unpaid_invoice');
select tt.fails(format($q$select public.svc_record_payment(%L, 200000, 'Tunai', null, 150000)$q$, tt.c4('inv')), 'insufficient_tendered');
select public.svc_record_payment(tt.c4('inv'), 200000, 'Tunai', null, 250000, false, 'aaaaaaaa-0000-4000-8000-000000000001');
select tt.eq((select change_amount from service_payments where invoice_id=tt.c4('inv') and request_id='aaaaaaaa-0000-4000-8000-000000000001'), 50000::numeric, 'kembalian tunai dihitung');
select tt.eq((select status from service_invoices where id=tt.c4('inv')), 'sebagian', 'belum lunas');
-- klik ganda dengan request_id yang sama tidak membuat pembayaran baru
select public.svc_record_payment(tt.c4('inv'), 200000, 'Tunai', null, 250000, false, 'aaaaaaaa-0000-4000-8000-000000000001');
select tt.eq((select count(*) from service_payments where invoice_id=tt.c4('inv'))::int, 1, 'tidak ada pembayaran ganda');
select tt.fails(format($q$select public.svc_handover(%L,'Budi')$q$, tt.c4('a')), 'unpaid_invoice');
-- Skenario 10/11: QRIS manual, transfer
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'QRIS', 'QR-1')$q$, tt.c4('inv')), 'payment_not_confirmed');
select public.svc_record_payment(tt.c4('inv'), 100000, 'QRIS', 'QR-1', null, true);
select public.svc_record_payment(tt.c4('inv'), 200000, 'Transfer Bank', 'TRF-9', null, true);
select tt.eq((select status from service_invoices where id=tt.c4('inv')), 'dibayar', 'lunas setelah dikonfirmasi');
select tt.eq(tt.st(tt.c4('a')), 'menunggu_pengambilan', 'siap diserahkan');
select tt.eq((select count(distinct receipt_no) from service_payments where invoice_id=tt.c4('inv'))::int, 3, 'nomor transaksi unik per pembayaran');
select tt.fails(format($q$select public.svc_record_payment(%L, 1000, 'Tunai')$q$, tt.c4('inv')), 'invoice_not_payable');
-- Skenario 12-14: cetak & cetak ulang tanpa transaksi baru
select tt.eq(public.svc_log_print(tt.c4('a'), 'nota_servis', null, 58), 1, 'cetak pertama nota');
select tt.eq(public.svc_log_print(tt.c4('a'), 'nota_servis', null, 80), 2, 'cetak ulang nota ke-2');
select (select id from service_payments where invoice_id=tt.c4('inv') order by paid_at limit 1) as pid \gset
select tt.eq(public.svc_log_print(tt.c4('a'), 'struk_pembayaran', :'pid', 80), 1, 'cetak struk');
select tt.eq(public.svc_log_print(tt.c4('a'), 'struk_pembayaran', :'pid', 80), 2, 'cetak ulang struk');
select tt.eq((select count(*) from service_payments where invoice_id=tt.c4('inv'))::int, 3, 'cetak ulang tidak membuat transaksi baru');
select tt.fails(format($q$select public.svc_log_print(%L, 'struk_pembayaran', gen_random_uuid(), 80)$q$, tt.c4('a')), 'payment_not_found');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_log_print(%L, 'nota_servis', null, 80)$q$, tt.c4('a')), 'forbidden_role');
select tt.as_user('cs');
select public.svc_handover(tt.c4('a'), 'Budi');
select tt.eq(tt.st(tt.c4('a')), 'selesai', 'serah terima setelah lunas');

-- ===== Skenario 2: laptop mati total: CS hanya mencatat, teknisi mendiagnosis dan membuat estimasi =====
select tt.as_user('cs');
insert into ctx4 select 'b', public.svc_create_walkin(current_setting('tt.branch')::uuid, jsonb_build_object('id', current_setting('tt.cust')), 'servis_berbayar',
  '{"origin":"toko_lain","brand":"Dell","model":"Inspiron"}'::jsonb, null, 'Kerusakan laptop', 'Mati total', '{"condition_notes":"Normal"}'::jsonb, tt.id('tech1'));
select tt.as_user('tech1');
select public.svc_tech_start(tt.c4('b'));
select public.svc_save_diagnosis(tt.c4('b'), '{"inspection_result":"Motherboard korsleting"}'::jsonb, '[{"damage":"Motherboard korslet"}]'::jsonb);
insert into ctx4 select 'eb', public.svc_create_estimate(tt.c4('b'), '[{"kind":"jasa","description":"Servis motherboard","qty":1,"unit_price":800000}]'::jsonb, 5, null, null, false);
select tt.eq((select origin from service_estimates where id=tt.c4('eb')), 'teknisi', 'estimasi dari teknisi');
select tt.eq((select validation_status from service_estimates where id=tt.c4('eb')), 'tidak_perlu', 'tidak perlu validasi');
select tt.as_user('cs');
select public.svc_send_estimate(tt.c4('eb'));
select tt.eq(tt.st(tt.c4('b')), 'menunggu_persetujuan_customer', 'menunggu persetujuan');
-- Skenario 6: belum dijawab -> pekerjaan tetap tertunda
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"mulai"}')$q$, tt.c4('b')), 'wrong_status');

-- ===== CS membuat estimasi, teknisi menilai tidak sesuai -> revisi; Skenario 5: tambahan ditolak =====
select tt.as_user('cs');
insert into ctx4 select 'c', public.svc_create_walkin(current_setting('tt.branch')::uuid, jsonb_build_object('id', current_setting('tt.cust')), 'servis_berbayar',
  '{"origin":"pribadi","brand":"Lenovo","model":"V14"}'::jsonb, null, 'Kerusakan laptop', 'Layar bergaris', '{"condition_notes":"Baik"}'::jsonb, tt.id('tech1'));
insert into ctx4 select 'ec', public.svc_cs_create_estimate(tt.c4('c'), '[{"kind":"jasa","description":"Ganti kabel LCD","qty":1,"unit_price":200000}]'::jsonb, 1, null);
select tt.as_user('tech1');
select public.svc_tech_start(tt.c4('c'));
select public.svc_save_diagnosis(tt.c4('c'), '{"inspection_result":"Panel LCD rusak, bukan kabel"}'::jsonb, '[{"damage":"Panel LCD pecah internal"}]'::jsonb);
select public.svc_validate_estimate(tt.c4('ec'), 'tidak_sesuai', 'Penyebab sebenarnya panel LCD');
select tt.as_user('cs');
select tt.fails(format($q$select public.svc_record_estimate_decision(%L, true, 'setuju di toko')$q$, tt.c4('ec')), 'estimate_invalid_validation');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_create_estimate(%L, '[{"kind":"sparepart","description":"Panel LCD","qty":1,"unit_price":900000}]'::jsonb, 3, null, null, false)$q$, tt.c4('c')), 'reason_required');
insert into ctx4 select 'ec2', public.svc_create_estimate(tt.c4('c'), '[{"kind":"sparepart","description":"Panel LCD","qty":1,"unit_price":900000}]'::jsonb, 3, null, null, false, 'Estimasi awal CS tidak sesuai hasil diagnosis');
select tt.eq((select validation_status from service_estimates where id=tt.c4('ec')), 'direvisi', 'estimasi CS ditandai direvisi');
select tt.eq((select status from service_estimates where id=tt.c4('ec')), 'digantikan', 'estimasi lama tetap tersimpan');
select tt.eq((select count(*) from service_estimates where ticket_id=tt.c4('c'))::int, 2, 'riwayat estimasi lengkap');
select tt.as_user('cs');
select public.svc_send_estimate(tt.c4('ec2'));
select public.svc_record_estimate_decision(tt.c4('ec2'), true, 'Setuju via telepon, pemilik');
select tt.eq(tt.st(tt.c4('c')), 'sedang_diperbaiki', 'revisi disetujui');
-- tambahan ditolak -> pekerjaan lanjut sesuai yang disetujui
select tt.as_user('tech1');
select public.svc_save_diagnosis(tt.c4('c'), '{"inspection_result":"Baterai lemah"}'::jsonb, '[{"damage":"Baterai drop"}]'::jsonb);
insert into ctx4 select 'ect', public.svc_create_estimate(tt.c4('c'), '[{"kind":"sparepart","description":"Baterai","qty":1,"unit_price":350000}]'::jsonb, 1, null, null, true, 'Baterai lemah ditemukan');
select tt.as_user('cs');
select public.svc_send_estimate(tt.c4('ect'));
select public.svc_record_estimate_decision(tt.c4('ect'), false, 'Pelanggan menolak tambahan');
select tt.eq(tt.st(tt.c4('c')), 'sedang_diperbaiki', 'tambahan ditolak, lanjut sesuai yang disetujui');
select tt.eq(public._svc_approved_total(tt.c4('c')), 900000::numeric, 'tagihan tidak memuat tambahan yang ditolak');

-- ===== Portal: tidak membocorkan catatan internal; pelanggan lain tidak bisa memutuskan =====
select tt.as_user('cust');
select tt.eq(position('Pelanggan menumpahkan' in public.customer_ticket_service_info(tt.c4('a'))::text), 0, 'dugaan awal CS internal tidak bocor');
select tt.as_user('cust2');
select tt.fails(format($q$select public.customer_ticket_service_info(%L)$q$, tt.c4('a')), 'ticket_not_found');
select 'TES REVISI LULUS' as hasil;
