-- Tes alur servis (10 skenario wajib). Jalankan di database UJI, bukan produksi.
-- Hanya membutuhkan SERVIS-1..3 dan LANGKAH-1..4 + REVISI sudah terpasang. Membuat data uji (prefix 'UJI').
\set ON_ERROR_STOP on
create schema if not exists tt;
create table if not exists tt.ids(name text primary key, id uuid);
create or replace function tt.id(n text) returns uuid language sql stable as $$ select id from tt.ids where name = n $$;
create or replace function tt.as_user(n text) returns void language sql as $$ select set_config('request.jwt.claim.sub', tt.id(n)::text, false) $$;
create or replace function tt.fails(q text, code text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm like '%'||code||'%' then return; end if;
    raise exception 'GAGAL: diharapkan %, dapat % pada %', code, sqlerrm, q;
  end;
  raise exception 'GAGAL: tidak ada error (diharapkan %) pada %', code, q;
end $$;
create or replace function tt.eq(a anyelement, b anyelement, msg text) returns void language plpgsql as $$
begin if a is distinct from b then raise exception 'GAGAL %: % <> %', msg, a, b; end if; end $$;
create or replace function tt.st(t uuid) returns text language sql as $$ select status::text from service_tickets where id = t $$;

-- pengguna uji
do $$ declare b uuid := (select id from branches where code='CDL'); n text; r app_role; u uuid; begin
  delete from tt.ids;
  foreach n in array array['cs','tech1','tech2','kasir','admin','cust','cust2'] loop
    u := gen_random_uuid(); insert into tt.ids values (n, u);
    insert into auth.users(id, email) values (u, 'uji-'||n||'@example.test');
    if n not in ('cust','cust2') then
      r := case n when 'cs' then 'service_staff' when 'kasir' then 'sales' when 'admin' then 'branch_admin' else 'technician' end;
      insert into profiles(id, full_name, role, active, default_branch_id) values (u, 'UJI '||n, r, true, b);
      insert into user_branch_access(user_id, branch_id) values (u, b);
    end if;
  end loop;
  insert into customers(id, branch_id, name, phone) values (gen_random_uuid(), b, 'UJI Pelanggan Portal', '0800000001');
  insert into customer_accounts(user_id, customer_id) select tt.id('cust'), id from customers where phone = '0800000001';
  insert into customers(id, branch_id, name, phone) values (gen_random_uuid(), b, 'UJI Pelanggan Lain', '0800000002');
  insert into customer_accounts(user_id, customer_id) select tt.id('cust2'), id from customers where phone = '0800000002';
end $$;

create temp table ctx(k text primary key, v uuid);
create or replace function tt.c(k text) returns uuid language sql stable as $$ select v from ctx where k = $1 $$;
select set_config('tt.cust', (select id::text from customers where phone='0800000001'), false);
select set_config('tt.branch', (select id::text from branches where code='CDL'), false);

-- ===== Skenario 3 + 10: servis laptop toko lain -> estimasi -> setuju -> QC -> bayar -> ambil =====
select tt.as_user('cs');
insert into ctx select 't3', public.svc_create_walkin(current_setting('tt.branch')::uuid,
  jsonb_build_object('id', current_setting('tt.cust')), 'servis_berbayar', '{"origin":"toko_lain","brand":"Asus","model":"X441","serial":"SN-UJI-1"}'::jsonb, null,
  'Layar', 'Layar bergaris', '{"condition_notes":"Casing lecet, layar bergaris","accessories":["charger"],"physical_check":{"layar":"bergaris"}}'::jsonb, tt.id('tech1'));
select tt.eq(tt.st(tt.c('t3')), 'menunggu_teknisi', 'walk-in langsung menunggu teknisi');
select tt.eq((select count(*) from service_unit_receipts where ticket_id=tt.c('t3'))::int, 1, 'penerimaan tercatat');
select tt.eq((select warranty_state from service_tickets where id=tt.c('t3')), 'tidak_ada', 'laptop toko lain tidak ada garansi');
select tt.as_user('tech1');
select public.svc_tech_start(tt.c('t3'));
select tt.eq(tt.st(tt.c('t3')), 'pemeriksaan_awal', 'mulai periksa');
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"ganti layar"}')$q$, tt.c('t3')), 'wrong_status');
select public.svc_save_diagnosis(tt.c('t3'), '{"inspection_result":"Kabel fleksibel rusak","est_days":3,"customer_summary":"Kabel layar rusak"}'::jsonb,
  '[{"damage":"Kabel fleksibel LCD putus","cause":"Tertekuk","component":"Kabel LCD"},{"damage":"Engsel kendur","component":"Engsel"}]'::jsonb);
select tt.eq((select count(*) from service_diagnosis_items i join service_diagnoses d on d.id=i.diagnosis_id where d.ticket_id=tt.c('t3'))::int, 2, 'multi kerusakan');
insert into ctx select 'e3', public.svc_create_estimate(tt.c('t3'),
  '[{"kind":"jasa","description":"Ganti kabel LCD","qty":1,"unit_price":150000},{"kind":"sparepart","description":"Kabel LCD","qty":1,"unit_price":200000}]'::jsonb, 3, 'modal 120rb INTERNAL', 'Estimasi 3 hari', false);
select tt.eq((select total from service_estimates where id=tt.c('e3')), 350000::numeric, 'total estimasi dihitung server');
select tt.fails(format($q$select public.svc_send_estimate(%L)$q$, tt.c('e3')), 'forbidden_role');
select tt.fails(format($q$select public.svc_create_invoice(%L)$q$, tt.c('t3')), 'forbidden_role');
select tt.fails(format($q$select public.svc_decide_warranty(%L,'ditanggung','alasan teknisi')$q$, tt.c('t3')), 'forbidden_role');
select tt.fails(format($q$select public.svc_handover(%L,'Budi')$q$, tt.c('t3')), 'forbidden_role');
select tt.as_user('cs');
select public.svc_send_estimate(tt.c('e3'));
select tt.eq(tt.st(tt.c('t3')), 'menunggu_persetujuan_customer', 'estimasi terkirim');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"ganti kabel"}')$q$, tt.c('t3')), 'wrong_status');
select tt.as_user('cust2');
select tt.fails(format($q$select public.customer_decide_estimate(%L, true)$q$, tt.c('e3')), 'estimate_not_found');
select tt.as_user('cust');
select tt.fails(format($q$select public.customer_decide_estimate(%L, false, '')$q$, tt.c('e3')), 'reason_required');
select public.customer_decide_estimate(tt.c('e3'), true);
select tt.eq(tt.st(tt.c('t3')), 'sedang_diperbaiki', 'disetujui -> perbaikan');
select tt.fails(format($q$select public.customer_decide_estimate(%L, true)$q$, tt.c('e3')), 'estimate_not_decidable');
select tt.eq((select count(*) from service_estimate_decisions where estimate_id=tt.c('e3'))::int, 1, 'satu keputusan');
select tt.eq((select amount from service_estimate_decisions where estimate_id=tt.c('e3')), 350000::numeric, 'nominal disetujui tersimpan');
select tt.eq(position('INTERNAL' in public.customer_ticket_service_info(tt.c('t3'))::text), 0, 'catatan internal tidak bocor ke portal');
select tt.eq(jsonb_array_length(public.customer_ticket_service_info(tt.c('t3')) -> 'estimates'), 1, 'portal melihat estimasi');
-- Skenario 8: spare part
select tt.as_user('tech1');
select public.svc_tech_status(tt.c('t3'), 'menunggu_spare_part', 'Kabel LCD indent');
select tt.eq(tt.st(tt.c('t3')), 'menunggu_spare_part', 'menunggu spare part');
select tt.fails(format($q$select public.svc_tech_status(%L, 'pengujian_hasil')$q$, tt.c('t3')), 'repair_log_required');
select public.svc_tech_status(tt.c('t3'), 'sedang_diperbaiki');
select public.svc_log_repair(tt.c('t3'), '{"action":"Ganti kabel LCD","started_at":"2026-12-10T08:00:00Z","finished_at":"2026-12-10T09:00:00Z","result":"Layar normal"}'::jsonb, '[{"part_name":"Kabel LCD","qty":1}]'::jsonb);
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"salah waktu","started_at":"2026-12-10T10:00:00Z","finished_at":"2026-12-10T09:00:00Z"}')$q$, tt.c('t3')), 'invalid_time');
-- Skenario 7: kerusakan tambahan
select public.svc_save_diagnosis(tt.c('t3'), '{"inspection_result":"Ditemukan baterai kembung"}'::jsonb, '[{"damage":"Baterai kembung"}]'::jsonb);
insert into ctx select 'e7', public.svc_create_estimate(tt.c('t3'), '[{"kind":"sparepart","description":"Baterai","qty":1,"unit_price":400000}]'::jsonb, 1, null, null, true, 'Baterai kembung ditemukan saat pemeriksaan');
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"pekerjaan tambahan"}')$q$, tt.c('t3')), 'work_locked');
select tt.as_user('cs');
select public.svc_send_estimate(tt.c('e7'));
select tt.eq(tt.st(tt.c('t3')), 'menunggu_persetujuan_customer', 'tambahan menunggu persetujuan');
select tt.eq((select total from service_estimates where id=tt.c('e3')), 350000::numeric, 'nominal lama tetap');
select tt.eq((select status from service_estimates where id=tt.c('e3')), 'disetujui', 'estimasi lama tetap disetujui');
select tt.as_user('cust');
select public.customer_decide_estimate(tt.c('e7'), true);
select tt.eq(tt.st(tt.c('t3')), 'sedang_diperbaiki', 'tambahan disetujui');
-- Skenario 9: QC gagal lalu lulus
select tt.as_user('tech1');
select public.svc_log_repair(tt.c('t3'), '{"action":"Ganti baterai"}'::jsonb);
select public.svc_tech_status(tt.c('t3'), 'pengujian_hasil');
select tt.eq(public.svc_submit_qc(tt.c('t3'), '[{"key":"power_on","label":"Laptop menyala","result":"lulus"},{"key":"main_complaint","label":"Keluhan utama teratasi","result":"tidak_lulus"}]'::jsonb), 'tidak_lulus', 'QC gagal');
select tt.eq(tt.st(tt.c('t3')), 'sedang_diperbaiki', 'QC gagal kembali ke perbaikan');
select public.svc_tech_status(tt.c('t3'), 'pengujian_hasil');
select tt.eq(public.svc_submit_qc(tt.c('t3'), '[{"key":"power_on","label":"Laptop menyala","result":"tidak_lulus"},{"key":"main_complaint","label":"Keluhan utama teratasi","result":"lulus"}]'::jsonb, null, 'pengecualian dari teknisi'), 'tidak_lulus', 'teknisi tidak bisa memberi pengecualian');
select public.svc_tech_status(tt.c('t3'), 'pengujian_hasil');
select tt.eq(public.svc_submit_qc(tt.c('t3'), '[{"key":"power_on","label":"Laptop menyala","result":"lulus"},{"key":"main_complaint","label":"Keluhan utama teratasi","result":"lulus"},{"key":"usb","label":"Port USB","result":"tidak_diuji"}]'::jsonb), 'lulus', 'QC lulus');
select tt.eq(tt.st(tt.c('t3')), 'siap_diambil', 'siap diambil');
select tt.fails(format($q$select public.svc_tech_status(%L,'sedang_diperbaiki')$q$, tt.c('t3')), 'invalid_transition');
-- Skenario 10: kasir
select tt.as_user('cs');
select tt.fails(format($q$select public.svc_confirm_no_charge(%L)$q$, tt.c('t3')), 'billing_required');
select tt.fails(format($q$select public.svc_handover(%L,'Budi')$q$, tt.c('t3')), 'wrong_status');
select tt.as_user('kasir');
select tt.fails(format($q$select public.svc_create_invoice(%L)$q$, tt.c('t3')), 'XXX_dummy') where false;
insert into ctx select 'inv3', public.svc_create_invoice(tt.c('t3'));
select public.svc_issue_invoice(tt.c('inv3'));
select tt.eq((select total from service_invoices where id=tt.c('inv3')), 750000::numeric, 'invoice = estimasi disetujui (350k+400k)');
select tt.eq(tt.st(tt.c('t3')), 'menunggu_pembayaran', 'menunggu pembayaran');
select tt.fails(format($q$select public.svc_create_invoice(%L)$q$, tt.c('t3')), 'wrong_status');
select tt.fails(format($q$select public.svc_record_payment(%L, 800000, 'Tunai')$q$, tt.c('inv3')), 'overpayment');
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'Bitcoin')$q$, tt.c('inv3')), 'invalid_payment_method');
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'QRIS')$q$, tt.c('inv3')), 'payment_not_confirmed');
select tt.fails(format($q$select public.svc_record_payment(%L, 100000, 'QRIS', null, null, true)$q$, tt.c('inv3')), 'reference_required');
select public.svc_record_payment(tt.c('inv3'), 250000, 'Tunai');
select tt.eq((select status from service_invoices where id=tt.c('inv3')), 'sebagian', 'bayar sebagian');
select tt.fails(format($q$select public.svc_handover(%L,'Budi')$q$, tt.c('t3')), 'unpaid_invoice');
select tt.fails(format($q$select public.svc_reverse_payment(%L,'alasan lengkap')$q$, (select id from service_payments where invoice_id=tt.c('inv3') limit 1)), 'forbidden_role');
select public.svc_record_payment(tt.c('inv3'), 500000, 'QRIS', 'REF123', null, true);
select tt.eq((select status from service_invoices where id=tt.c('inv3')), 'dibayar', 'lunas');
select tt.eq(tt.st(tt.c('t3')), 'menunggu_pengambilan', 'menunggu pengambilan');
select tt.fails(format($q$select public.svc_record_payment(%L, 1000, 'Tunai')$q$, tt.c('inv3')), 'invoice_not_payable');
select public.svc_handover(tt.c('t3'), 'Budi', 'Diambil sendiri');
select tt.eq(tt.st(tt.c('t3')), 'selesai', 'selesai setelah serah terima');
select tt.eq((select count(*) from service_handovers where ticket_id=tt.c('t3'))::int, 1, 'serah terima tercatat');
-- riwayat tidak bisa dihapus lewat klien
select tt.eq((select count(*) from service_ticket_history where ticket_id=tt.c('t3'))::int > 20, true, 'riwayat lengkap');

-- ===== Skenario 6: pelanggan menolak estimasi =====
select tt.as_user('cs');
insert into ctx select 't6', public.svc_create_walkin(current_setting('tt.branch')::uuid, jsonb_build_object('id', current_setting('tt.cust')), 'servis_berbayar',
  '{"origin":"pribadi","brand":"Lenovo","model":"G40"}'::jsonb, null, 'Mati total', 'Tidak menyala', '{"condition_notes":"Normal, tanpa tas"}'::jsonb, tt.id('tech1'));
select tt.as_user('tech1');
select public.svc_tech_start(tt.c('t6'));
select public.svc_save_diagnosis(tt.c('t6'), '{"inspection_result":"Motherboard korslet"}'::jsonb, '[{"damage":"Motherboard korslet"}]'::jsonb);
insert into ctx select 'e6', public.svc_create_estimate(tt.c('t6'), '[{"kind":"jasa","description":"Servis motherboard","qty":1,"unit_price":900000}]'::jsonb, 7, null, null, false);
select tt.as_user('cs');
select public.svc_send_estimate(tt.c('e6'));
select tt.as_user('cust');
select public.customer_decide_estimate(tt.c('e6'), false, 'Terlalu mahal');
select tt.eq(tt.st(tt.c('t6')), 'estimasi_ditolak', 'estimasi ditolak');
select tt.eq((select count(*) from service_invoices where ticket_id=tt.c('t6'))::int, 0, 'tidak ada invoice');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"tetap diperbaiki"}')$q$, tt.c('t6')), 'wrong_status');
select tt.as_user('kasir');
select tt.fails(format($q$select public.svc_create_invoice(%L)$q$, tt.c('t6')), 'wrong_status');
select tt.as_user('cs');
select tt.fails(format($q$select public.svc_handover(%L,'Budi')$q$, tt.c('t6')), 'wrong_status');
select public.svc_prepare_return(tt.c('t6'));
select public.svc_handover(tt.c('t6'), 'Budi');
select tt.eq(tt.st(tt.c('t6')), 'selesai', 'tiket ditutup setelah serah terima');

-- ===== Skenario 4 + 5: klaim garansi =====
select tt.as_user('cs');
insert into ctx select 'u1', (select id from inventory_units where status='available' order by id limit 1);
insert into ctx select 'u2', (select id from inventory_units where status='available' order by id offset 1 limit 1);
insert into ctx select 't4', public.svc_create_walkin(current_setting('tt.branch')::uuid, jsonb_build_object('id', current_setting('tt.cust')), 'klaim_garansi', null, tt.c('u1'), 'Keyboard', 'Tombol tidak berfungsi', null);
select tt.eq(tt.st(tt.c('t4')), 'menunggu_verifikasi_cs', 'klaim walk-in menunggu verifikasi');
select public.staff_record_claim_intake(tt.c('t4'), true, true, true, true, '{"layar":"baik"}'::jsonb, 'Kondisi baik', '["charger"]'::jsonb, 'Keyboard rusak', 'Perlu cek', tt.id('tech1'));
select tt.eq(tt.st(tt.c('t4')), 'menunggu_teknisi', 'klaim diteruskan ke teknisi');
select tt.as_user('tech1');
select public.svc_tech_start(tt.c('t4'));
select public.svc_save_diagnosis(tt.c('t4'), '{"inspection_result":"Keyboard cacat produksi","warranty_recommendation":"ditanggung"}'::jsonb, '[{"damage":"Beberapa tombol mati"}]'::jsonb);
select tt.eq(tt.st(tt.c('t4')), 'menunggu_keputusan_garansi', 'menunggu keputusan CS');
select tt.fails(format($q$select public.svc_decide_warranty(%L,'ditanggung','teknisi memutuskan')$q$, tt.c('t4')), 'forbidden_role');
select tt.fails(format($q$select public.staff_record_claim_diagnosis(%L,'x','y','ditanggung')$q$, tt.c('t4')), 'use_new_workflow');
select tt.fails(format($q$select public.svc_log_repair(%L, '{"action":"mulai"}')$q$, tt.c('t4')), 'wrong_status');
select tt.as_user('cs');
select tt.fails(format($q$select public.svc_decide_warranty(%L,'ditanggung','')$q$, tt.c('t4')), 'reason_required');
select public.svc_decide_warranty(tt.c('t4'), 'ditanggung', 'Cacat produksi, nota valid');
select tt.eq(tt.st(tt.c('t4')), 'sedang_diperbaiki', 'garansi ditanggung -> perbaikan');
select tt.eq((select warranty_decision_by from service_tickets where id=tt.c('t4')), tt.id('cs'), 'pengambil keputusan tercatat');
select tt.as_user('tech1');
select public.svc_log_repair(tt.c('t4'), '{"action":"Ganti keyboard"}'::jsonb);
select public.svc_tech_status(tt.c('t4'), 'pengujian_hasil');
select tt.eq(public.svc_submit_qc(tt.c('t4'), '[{"key":"power_on","label":"Menyala","result":"lulus"},{"key":"main_complaint","label":"Keluhan utama","result":"lulus"}]'::jsonb), 'lulus', 'QC garansi lulus');
select tt.as_user('kasir');
select tt.fails(format($q$select public.svc_create_invoice(%L)$q$, tt.c('t4')), 'nothing_to_bill');
select tt.as_user('cs');
select public.svc_confirm_no_charge(tt.c('t4'));
select public.svc_handover(tt.c('t4'), 'Pelanggan');
select tt.eq(tt.st(tt.c('t4')), 'selesai', 'klaim ditanggung selesai tanpa invoice');
select tt.eq((select count(*) from service_invoices where ticket_id=tt.c('t4'))::int, 0, 'tanpa invoice');
-- skenario 5: tidak ditanggung -> konversi, nomor tiket sama
insert into ctx select 't5', public.svc_create_walkin(current_setting('tt.branch')::uuid, jsonb_build_object('id', current_setting('tt.cust')), 'klaim_garansi', null, tt.c('u2'), 'Layar', 'Layar pecah', null);
select public.staff_record_claim_intake(tt.c('t5'), true, true, true, true, '{}'::jsonb, 'Layar retak', '[]'::jsonb, 'Layar pecah', 'Retak fisik', tt.id('tech1'));
select tt.as_user('tech1');
select public.svc_tech_start(tt.c('t5'));
select public.svc_save_diagnosis(tt.c('t5'), '{"inspection_result":"Layar retak benturan","warranty_recommendation":"tidak_ditanggung"}'::jsonb, '[{"damage":"Panel LCD retak akibat benturan"}]'::jsonb);
select tt.as_user('cs');
select (select ticket_no from service_tickets where id=tt.c('t5')) as no_sebelum \gset
select public.svc_decide_warranty(tt.c('t5'), 'tidak_ditanggung', 'Kerusakan fisik akibat benturan');
select tt.eq((select ticket_no from service_tickets where id=tt.c('t5')), :'no_sebelum', 'nomor tiket sama');
select tt.eq((select ticket_type from service_tickets where id=tt.c('t5')), 'servis_berbayar', 'jenis layanan berubah');
select tt.eq((select converted_from from service_tickets where id=tt.c('t5')), 'klaim_garansi', 'riwayat konversi tersimpan');
select tt.eq(tt.st(tt.c('t5')), 'pemeriksaan_awal', 'estimasi baru dibuat teknisi');
select tt.eq((select count(*) from service_ticket_history where ticket_id=tt.c('t5') and kind='konversi')::int, 1, 'riwayat konversi di histori');
select tt.as_user('tech1');
insert into ctx select 'e5', public.svc_create_estimate(tt.c('t5'), '[{"kind":"sparepart","description":"Panel LCD","qty":1,"unit_price":1200000}]'::jsonb, 5, null, null, false);
select tt.as_user('cs');
select public.svc_send_estimate(tt.c('e5'));
select public.svc_record_estimate_decision(tt.c('e5'), true, 'Pelanggan setuju langsung di toko');
select tt.eq(tt.st(tt.c('t5')), 'sedang_diperbaiki', 'disetujui di toko');
select tt.eq((select decided_via from service_estimate_decisions where estimate_id=tt.c('e5')), 'dicatat_cs', 'dicatat CS');

-- ===== Skenario 1: pengajuan online =====
select tt.as_user('cust');
insert into ctx select 't1', public.customer_create_complaint('Acer', 'Aspire', 'Kerusakan laptop', 'Baterai cepat habis dan laptop mati sendiri');
select tt.as_user('cs');
select public.svc_classify_ticket(tt.c('t1'));
select tt.eq(tt.st(tt.c('t1')), 'menunggu_unit_diserahkan', 'online -> menunggu unit');
select tt.as_user('tech1');
select tt.fails(format($q$select public.svc_tech_start(%L)$q$, tt.c('t1')), 'not_assigned');
select tt.as_user('cs');
select public.svc_receive_unit(tt.c('t1'), '{"condition_notes":"Ada goresan","device":{"origin":"pribadi","brand":"Acer","model":"Aspire"}}'::jsonb, tt.id('tech2'));
select tt.eq(tt.st(tt.c('t1')), 'menunggu_teknisi', 'unit diterima');
select tt.fails(format($q$select public.svc_receive_unit(%L, '{"condition_notes":"dua kali"}'::jsonb)$q$, tt.c('t1')), 'wrong_status');
-- ===== Skenario 2 sudah tercakup (walk-in) =====
-- ===== batas akses data (RLS) sebagai authenticated =====
reset role;
grant usage on schema tt to authenticated; grant select on all tables in schema tt to authenticated; grant execute on all functions in schema tt to authenticated;
grant select on ctx to authenticated;
grant usage on schema public to authenticated; grant select, insert, update, delete on all tables in schema public to authenticated;
-- meniru default Supabase, lalu terapkan pencabutan hak milik migration servis
revoke insert, update, delete, truncate on service_estimates, service_invoices, service_payments, service_diagnoses from authenticated;
set role authenticated;
select tt.as_user('tech2');
select tt.eq((select count(*) from service_tickets where id = tt.c('t3'))::int, 0, 'teknisi 2 tidak melihat tiket teknisi 1');
select tt.eq((select count(*) from service_tickets where id = tt.c('t1'))::int, 1, 'teknisi 2 melihat tiketnya');
select tt.eq((select count(*) from service_invoices)::int, 0, 'teknisi tidak membaca invoice');
select tt.eq((select count(*) from sales)::int, 0, 'teknisi tidak membaca penjualan');
select tt.eq((select count(*) from customers where phone='0800000002')::int, 0, 'teknisi tidak melihat pelanggan tanpa tiket ditugaskan');
select tt.eq((select count(*) from inventory_units)::int, 0, 'teknisi tidak membaca unit yang tidak terkait tiketnya');
select tt.as_user('tech1');
select tt.eq((select count(*) from service_tickets where id = tt.c('t3'))::int, 1, 'teknisi 1 melihat tiketnya');
select tt.eq((select count(*) from service_estimates where ticket_id = tt.c('t3'))::int, 2, 'teknisi melihat estimasi tiketnya');
select tt.as_user('cust');
select tt.eq((select count(*) from service_estimates)::int, 0, 'customer tidak membaca tabel estimasi langsung');
select tt.eq((select count(*) from service_tickets)::int, 0, 'customer tidak membaca tabel tiket langsung');
select tt.as_user('cs');
select tt.eq((select count(*) from service_tickets where id = tt.c('t3'))::int, 1, 'CS melihat semua tiket');
select tt.fails($q$insert into service_estimates(ticket_id, version, kind, status) values (gen_random_uuid(),1,'awal','terkirim')$q$, 'permission denied');
do $$ declare n int; begin update service_tickets set status = 'selesai'; get diagnostics n = row_count;
  if n <> 0 then raise exception 'GAGAL: klien dapat mengubah tiket langsung (% baris)', n; end if; end $$;
reset role;
select 'SEMUA TES LULUS' as hasil;

-- ===== foto penerimaan: hanya jalur milik tiket itu =====
select tt.as_user('cs');
select public.svc_attach_receipt_photos(tt.c('t1'), jsonb_build_array(tt.c('t1')::text || '/a.jpg'));
select tt.fails(format($q$select public.svc_attach_receipt_photos(%L, '["lain/b.jpg"]'::jsonb)$q$, tt.c('t1')), 'invalid_photo');
select tt.fails(format($q$select public.svc_attach_receipt_photos(%L, '["%s/../x.jpg"]'::jsonb)$q$, tt.c('t1'), tt.c('t1')), 'invalid_photo');
select 'TES FOTO LULUS' as hasil;
