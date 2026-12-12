-- Tes SERVIS-5: draf & koreksi invoice, PPN (aktif/nonaktif/non-PKP/DPP nilai lain/snapshot), pembayaran tunai/QRIS/transfer,
-- DP + pelunasan, anti pembayaran ganda, hak akses CS/Kasir/Teknisi. Jalankan SETELAH servis_test.sql (helper schema tt + pengguna uji).
\set ON_ERROR_STOP on
create temp table if not exists ctx5(k text primary key, v uuid);
grant all on ctx5 to public;
create or replace function tt.c5(k text) returns uuid language sql stable as $$ select v from ctx5 where k = $1 $$;
select set_config('tt.branch', (select id::text from branches where code='CDL'), false);
select set_config('tt.cust', (select id::text from customers where phone='0800000001'), false);

-- pembangun tiket: terima -> estimasi (jasa 100rb + part 400rb) -> disetujui -> diperbaiki -> QC lulus (status siap_diambil)
create or replace function tt.mk5() returns uuid language plpgsql as $$
declare a uuid; e uuid;
begin
  perform tt.as_user('cs');
  a := public.svc_create_walkin(current_setting('tt.branch')::uuid, jsonb_build_object('id', current_setting('tt.cust')), 'servis_berbayar',
    '{"origin":"pribadi","brand":"HP","model":"14s"}'::jsonb, null, 'Kerusakan laptop', 'Mati total', '{"condition_notes":"Mulus"}'::jsonb, tt.id('tech1'));
  perform public.svc_set_cs_assessment(a, 'Mati total setelah jatuh');
  e := public.svc_cs_create_estimate(a, '[{"kind":"jasa","description":"Servis mainboard","qty":1,"unit_price":100000},{"kind":"sparepart","description":"IC power","qty":2,"unit_price":200000}]'::jsonb, 2, 'Estimasi');
  perform public.svc_record_estimate_decision(e, true, 'Disetujui di meja CS');
  perform tt.as_user('tech1');
  perform public.svc_tech_start(a);
  perform public.svc_save_diagnosis(a, '{"inspection_result":"IC power rusak"}'::jsonb, '[{"damage":"IC power"}]'::jsonb);
  perform public.svc_validate_estimate(e, 'sesuai', 'Sesuai');
  perform public.svc_log_repair(a, '{"action":"Ganti IC power"}'::jsonb, '[{"part_name":"IC power","qty":2}]'::jsonb);
  perform public.svc_tech_status(a, 'pengujian_hasil');
  perform public.svc_submit_qc(a, '[{"key":"power_on","label":"Menyala","result":"lulus"},{"key":"main_complaint","label":"Keluhan utama","result":"lulus"}]'::jsonb);
  return a;
end $$;

-- ===== 1. Hak akses: CS dan Kasir sama-sama boleh membuat invoice; Teknisi tidak =====
insert into ctx5 select 'tk1', tt.mk5();
insert into ctx5 select 'tk2', tt.mk5();
select tt.eq(tt.st(tt.c5('tk1')), 'siap_diambil', 'QC lulus -> siap diambil');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_create_invoice(%L)$q$, tt.c5('tk1')), 'forbidden_role');
select tt.as_user('cs');
insert into ctx5 select 'inv1', public.svc_create_invoice(tt.c5('tk1'));
select tt.as_user('kasir');
insert into ctx5 select 'inv2', public.svc_create_invoice(tt.c5('tk2'));
select tt.eq((select count(*) from service_invoices where id in (tt.c5('inv1'), tt.c5('inv2')) and status='belum_dibayar' and issued_at is null)::int, 2, 'CS & Kasir sama-sama dapat membuat invoice (draf)');
select tt.eq((select created_by from service_invoices where id=tt.c5('inv1')), tt.id('cs'), 'pembuat invoice tercatat (CS)');
select tt.eq((select created_by from service_invoices where id=tt.c5('inv2')), tt.id('kasir'), 'pembuat invoice tercatat (Kasir)');
select tt.eq((select subtotal_jasa from service_invoices where id=tt.c5('inv1')), 100000::numeric, 'subtotal jasa');
select tt.eq((select subtotal_part from service_invoices where id=tt.c5('inv1')), 400000::numeric, 'subtotal spare part');
select tt.eq(tt.st(tt.c5('tk1')), 'siap_diambil', 'draf belum mengubah status tiket');

-- ===== 2. Draf: tidak bisa dibayar; dapat dikoreksi dengan alasan & riwayat; teknisi tidak boleh =====
select tt.as_user('cs');
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'Tunai')$q$, tt.c5('inv1')), 'invoice_not_issued');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_update_invoice_items(%L, '[{"kind":"jasa","description":"x","qty":1,"unit_price":1}]'::jsonb, 'koreksi')$q$, tt.c5('inv1')), 'forbidden_role');
select tt.fails(format($q$select public.svc_issue_invoice(%L)$q$, tt.c5('inv1')), 'forbidden_role');
select tt.as_user('cs');
select tt.fails(format($q$select public.svc_update_invoice_items(%L, '[{"kind":"jasa","description":"Servis","qty":1,"unit_price":100000}]'::jsonb, '')$q$, tt.c5('inv1')), 'invalid_note');
select tt.fails(format($q$select public.svc_update_invoice_items(%L, '[{"kind":"jasa","description":"Servis","qty":0,"unit_price":100000}]'::jsonb, 'koreksi')$q$, tt.c5('inv1')), 'invalid_items');
select tt.fails(format($q$select public.svc_update_invoice_items(%L, '[{"kind":"lain","description":"Servis","qty":1,"unit_price":100000}]'::jsonb, 'koreksi')$q$, tt.c5('inv1')), 'invalid_items');
select tt.fails(format($q$select public.svc_update_invoice_items(%L, '[]'::jsonb, 'koreksi')$q$, tt.c5('inv1')), 'items_required');
select public.svc_update_invoice_items(tt.c5('inv1'),
  '[{"kind":"jasa","description":"Servis mainboard","qty":1,"unit_price":100000},{"kind":"sparepart","description":"IC power","qty":2,"unit_price":200000}]'::jsonb, 'Harga sama, hanya uji koreksi');
select tt.eq((select count(*) from service_invoice_changes where invoice_id=tt.c5('inv1') and action='rincian_diubah' and actor_id=tt.id('cs'))::int, 1, 'koreksi tercatat di riwayat dengan petugas');
select tt.eq((select total from service_invoices where id=tt.c5('inv1')), 500000::numeric, 'total = subtotal setelah koreksi');

-- ===== 3. PPN nonaktif (default): tidak dipungut =====
select public.svc_issue_invoice(tt.c5('inv1'));
select tt.eq((select tax_amount from service_invoices where id=tt.c5('inv1')), 0::numeric, 'PPN nonaktif -> pajak 0');
select tt.eq((select total from service_invoices where id=tt.c5('inv1')), 500000::numeric, 'total tanpa pajak');
select tt.eq((select status from service_invoices where id=tt.c5('inv1')), 'menunggu_pembayaran', 'terbit -> menunggu pembayaran');
select tt.eq(tt.st(tt.c5('tk1')), 'menunggu_pembayaran', 'tiket menunggu pembayaran');
select tt.eq((select issued_by from service_invoices where id=tt.c5('inv1')), tt.id('cs'), 'penerbit tercatat');
select tt.fails(format($q$select public.svc_update_invoice_items(%L, '[{"kind":"jasa","description":"Servis","qty":1,"unit_price":1}]'::jsonb, 'koreksi')$q$, tt.c5('inv1')), 'invoice_issued');
select tt.fails(format($q$select public.svc_issue_invoice(%L)$q$, tt.c5('inv1')), 'invoice_issued');

-- ===== 4. PPN aktif tetapi belum PKP: tidak dipungut =====
update app_settings set value='true'::jsonb where key='ppn_enabled';
select tt.as_user('kasir');
select public.svc_issue_invoice(tt.c5('inv2'));
select tt.eq((select tax_amount from service_invoices where id=tt.c5('inv2')), 0::numeric, 'aktif tapi belum PKP -> tidak dipungut');
select tt.eq((select tax_applied from service_invoices where id=tt.c5('inv2')), false, 'tax_applied false');

-- ===== 5. PPN aktif + PKP, DPP nilai lain 11/12 x 12% (efektif 11%) =====
update app_settings set value='true'::jsonb where key='company_pkp';
select tt.as_user('cs');
insert into ctx5 select 'tk3', tt.mk5();
select tt.as_user('cs');
insert into ctx5 select 'inv3', public.svc_create_invoice(tt.c5('tk3'));
select public.svc_issue_invoice(tt.c5('inv3'));
select tt.eq((select tax_base from service_invoices where id=tt.c5('inv3')), 458333::numeric, 'DPP = 500000 x 11/12');
select tt.eq((select tax_amount from service_invoices where id=tt.c5('inv3')), 55000::numeric, 'PPN = 12% x DPP = 55.000 (efektif 11%)');
select tt.eq((select total from service_invoices where id=tt.c5('inv3')), 555000::numeric, 'total = subtotal + PPN');
select tt.eq((select tax_rate from service_invoices where id=tt.c5('inv3')), 12::numeric, 'tarif tersimpan');
-- ===== 6. Metode normal 12% dari subtotal =====
update app_settings set value='"normal"'::jsonb where key='ppn_method';
insert into ctx5 select 'tk4', tt.mk5();
select tt.as_user('cs');
insert into ctx5 select 'inv4', public.svc_create_invoice(tt.c5('tk4'));
select public.svc_issue_invoice(tt.c5('inv4'));
select tt.eq((select tax_amount from service_invoices where id=tt.c5('inv4')), 60000::numeric, 'metode normal: 12% x 500.000');
select tt.eq((select total from service_invoices where id=tt.c5('inv4')), 560000::numeric, 'total normal');
-- ===== 7. Snapshot: mengubah pengaturan tidak mengubah invoice lama =====
update app_settings set value='11'::jsonb where key='ppn_rate';
update app_settings set value='false'::jsonb where key='ppn_enabled';
select tt.eq((select tax_amount from service_invoices where id=tt.c5('inv3')), 55000::numeric, 'invoice lama tidak berubah (dpp nilai lain)');
select tt.eq((select tax_amount from service_invoices where id=tt.c5('inv4')), 60000::numeric, 'invoice lama tidak berubah (normal)');
select tt.eq((select total from service_invoices where id=tt.c5('inv4')), 560000::numeric, 'total lama tetap');
-- konfigurasi tidak valid ditolak saat terbit
update app_settings set value='true'::jsonb where key='ppn_enabled'; update app_settings set value='120'::jsonb where key='ppn_rate';
insert into ctx5 select 'tk5', tt.mk5();
select tt.as_user('cs');
insert into ctx5 select 'inv5', public.svc_create_invoice(tt.c5('tk5'));
select tt.fails(format($q$select public.svc_issue_invoice(%L)$q$, tt.c5('inv5')), 'invalid_tax_config');
update app_settings set value='12'::jsonb where key='ppn_rate'; update app_settings set value='false'::jsonb where key='ppn_enabled';
select public.svc_issue_invoice(tt.c5('inv5'));

-- ===== 8. Pembayaran: tunai uang pas (inv1, 500.000) =====
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_record_payment(%L, 500000, 'Tunai')$q$, tt.c5('inv1')), 'forbidden_role');
select tt.as_user('cs');
select public.svc_record_payment(tt.c5('inv1'), 500000, 'Tunai', null, 500000, false, 'cccccccc-0000-4000-8000-000000000001');
select tt.eq((select status from service_invoices where id=tt.c5('inv1')), 'dibayar', 'tunai pas -> lunas');
select tt.eq((select change_amount from service_payments where invoice_id=tt.c5('inv1')), 0::numeric, 'kembalian 0');
select tt.eq(tt.st(tt.c5('tk1')), 'menunggu_pengambilan', 'lunas -> menunggu pengambilan');
select tt.fails(format($q$select public.svc_record_payment(%L, 1000, 'Tunai')$q$, tt.c5('inv1')), 'invoice_not_payable');
select public.svc_handover(tt.c5('tk1'), 'Budi');
select tt.eq(tt.st(tt.c5('tk1')), 'selesai', 'laptop diserahkan setelah lunas');

-- ===== 9. Kasir: DP tunai dengan kembalian, QRIS, transfer, pelunasan; validasi (inv2, 500.000) =====
select tt.as_user('kasir');
select tt.fails(format($q$select public.svc_record_payment(%L, 0, 'Tunai')$q$, tt.c5('inv2')), 'invalid_amount');
select tt.fails(format($q$select public.svc_record_payment(%L, 600000, 'Tunai')$q$, tt.c5('inv2')), 'overpayment');
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'Tunai', null, 50000)$q$, tt.c5('inv2')), 'insufficient_tendered');
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'QRIS')$q$, tt.c5('inv2')), 'payment_not_confirmed');
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'QRIS', null, null, true)$q$, tt.c5('inv2')), 'reference_required');
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'Transfer Bank', null, null, true)$q$, tt.c5('inv2')), 'reference_required');
select tt.eq((select count(*) from service_payments where invoice_id=tt.c5('inv2'))::int, 0, 'QRIS/transfer tanpa konfirmasi/referensi tidak tersimpan');
select tt.eq((select status from service_invoices where id=tt.c5('inv2')), 'menunggu_pembayaran', 'status tetap menunggu pembayaran');
select public.svc_record_payment(tt.c5('inv2'), 150000, 'Tunai', null, 200000, false, 'cccccccc-0000-4000-8000-000000000002');
select tt.eq((select change_amount from service_payments where request_id='cccccccc-0000-4000-8000-000000000002'), 50000::numeric, 'kembalian 50.000');
select tt.eq((select status from service_invoices where id=tt.c5('inv2')), 'sebagian', 'DP -> sebagian dibayar');
-- klik ganda/retry dengan request_id sama
select public.svc_record_payment(tt.c5('inv2'), 150000, 'Tunai', null, 200000, false, 'cccccccc-0000-4000-8000-000000000002');
select tt.eq((select count(*) from service_payments where invoice_id=tt.c5('inv2'))::int, 1, 'retry request sama tidak menggandakan');
-- ketukan ulang dengan request_id baru (nominal & metode sama, <15 detik)
select tt.fails(format($q$select public.svc_record_payment(%L, 150000, 'Tunai', null, 200000, false, 'cccccccc-0000-4000-8000-000000000099')$q$, tt.c5('inv2')), 'duplicate_payment');
select tt.eq((select count(*) from service_payments where invoice_id=tt.c5('inv2'))::int, 1, 'ketukan ulang tidak menggandakan');
select public.svc_record_payment(tt.c5('inv2'), 100000, 'QRIS', 'QR-8891', null, true, 'cccccccc-0000-4000-8000-000000000003');
select public.svc_record_payment(tt.c5('inv2'), 250000, 'Transfer Bank', 'TRF-4471', null, true, 'cccccccc-0000-4000-8000-000000000004');
select tt.eq((select status from service_invoices where id=tt.c5('inv2')), 'dibayar', 'pelunasan lewat transfer -> lunas');
select tt.eq((select count(*) from service_payments where invoice_id=tt.c5('inv2') and receipt_no is not null)::int, 3, 'setiap pembayaran punya nomor struk sendiri');
select tt.eq((select coalesce(sum(amount),0) from service_payments where invoice_id=tt.c5('inv2')), 500000::numeric, 'total pembayaran = tagihan');

-- ===== 10. Reversal mengembalikan status ke menunggu pembayaran =====
select tt.as_user('cs');
select tt.eq((select count(*) from service_invoices where id=tt.c5('inv5') and status='menunggu_pembayaran')::int, 1, 'inv5 terbit');
select public.svc_record_payment(tt.c5('inv5'), 500000, 'Tunai', null, 500000, false, 'cccccccc-0000-4000-8000-000000000005');
select tt.as_user('admin');
select public.svc_reverse_payment((select id from service_payments where request_id='cccccccc-0000-4000-8000-000000000005'), 'Salah input nominal');
select tt.eq((select status from service_invoices where id=tt.c5('inv5')), 'menunggu_pembayaran', 'reversal -> kembali menunggu pembayaran');

-- ===== 11. Log cetak invoice =====
select tt.as_user('kasir');
select tt.eq(public.svc_log_print(tt.c5('tk2'), 'invoice_servis', null, 80), 1, 'cetak invoice tercatat');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_log_print(%L,'invoice_servis',null,80)$q$, tt.c5('tk2')), 'forbidden_role');
select 'SERVIS-5 TEST: SEMUA LULUS' as hasil;

-- ===== 12. Pembatalan draf oleh admin tercatat; CS tidak boleh =====
update app_settings set value='false'::jsonb where key='ppn_enabled';
select tt.as_user('cs');
insert into ctx5 select 'tk6', tt.mk5();
select tt.as_user('cs');
insert into ctx5 select 'inv6', public.svc_create_invoice(tt.c5('tk6'));
select tt.fails(format($q$select public.svc_void_invoice(%L,'salah buat draf')$q$, tt.c5('inv6')), 'forbidden_role');
select tt.as_user('admin');
select public.svc_void_invoice(tt.c5('inv6'), 'salah buat draf');
select tt.eq((select count(*) from service_invoice_changes where invoice_id=tt.c5('inv6') and action='dibatalkan')::int, 1, 'pembatalan tercatat');
select tt.as_user('cs');
insert into ctx5 select 'inv6b', public.svc_create_invoice(tt.c5('tk6'));
select tt.eq((select count(*) from service_invoices where ticket_id=tt.c5('tk6') and status <> 'dibatalkan')::int, 1, 'draf baru dapat dibuat setelah pembatalan');
select 'SERVIS-5 TEST (lanjutan): SEMUA LULUS' as hasil;
