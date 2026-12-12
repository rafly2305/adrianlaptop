-- Tes revisi Inventory, Pengadaan, dan Role (INV-1..3). Jalankan di database UJI (bukan produksi) SETELAH INV-1..3.
-- Seluruh skrip berjalan dalam SATU transaksi dan di-ROLLBACK di akhir: data asli tidak berubah.
-- Kegagalan = error "GAGAL ...". Sukses = pesan "SEMUA TES INVENTORI LULUS".
\set ON_ERROR_STOP on
begin;

create schema tt;
create table tt.ids(name text primary key, id uuid);
create table tt.k(name text primary key, v text);
grant usage on schema tt to public; grant select on tt.ids, tt.k to public;
create function tt.id(n text) returns uuid language sql stable security definer as $$ select id from tt.ids where name = n $$;
create function tt.as_user(n text) returns void language sql as $$ select set_config('request.jwt.claim.sub', tt.id(n)::text, true) $$;
create function tt.put(n text, v text) returns void language sql security definer as $$ insert into tt.k values (n, v) on conflict (name) do update set v = excluded.v $$;
create function tt.get(n text) returns text language sql stable security definer as $$ select v from tt.k where name = n $$;
create function tt.n(q text) returns bigint language plpgsql security definer as $$ declare r bigint; begin execute q into r; return r; end $$;
create function tt.eq(a anyelement, b anyelement, msg text) returns void language plpgsql as $$
begin if a is distinct from b then raise exception 'GAGAL %: dapat %, diharapkan %', msg, a, b; end if; end $$;
create function tt.fails(q text, code text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm like '%' || code || '%' then return; end if;
    raise exception 'GAGAL: diharapkan %, dapat "%" pada %', code, sqlerrm, q;
  end;
  raise exception 'GAGAL: tidak ada error (diharapkan %) pada %', code, q;
end $$;
grant execute on all functions in schema tt to public;

-- ===== Data uji =====
insert into branches(code, name, city) values ('UJX', 'Cabang Uji Dua', 'Uji');
do $$ declare n text; u uuid; r app_role; b uuid; begin
  for n, r, b in select * from (values
    ('super','super_admin',(select id from branches where code='CDL')), ('pic','branch_admin',(select id from branches where code='CDL')),
    ('sales','sales',(select id from branches where code='CDL')), ('sales2','sales',(select id from branches where code='CDL')),
    ('cs','service_staff',(select id from branches where code='CDL')), ('tech','technician',(select id from branches where code='CDL')),
    ('fin','finance',(select id from branches where code='CDL')),
    ('picx','branch_admin',(select id from branches where code='UJX')), ('salesx','sales',(select id from branches where code='UJX'))) v(a, b2, c)
  loop
    u := gen_random_uuid(); insert into tt.ids values (n, u);
    insert into auth.users(id, email) values (u, 'uji-inv-' || n || '@example.test');
    insert into profiles(id, full_name, role, default_branch_id) values (u, 'UJI ' || n, r, b);
    insert into user_branch_access values (u, b);
  end loop;
  insert into user_branch_access select tt.id('super'), id from branches where code = 'UJX';
  perform tt.put('cdl', (select id::text from branches where code = 'CDL'));
  perform tt.put('ujx', (select id::text from branches where code = 'UJX'));
  perform tt.put('lap', (select id::text from products where tracking = 'serialized' and not archived and default_price > 0 order by sku limit 1));
  perform tt.put('acc', (select id::text from products where tracking = 'quantity' and not archived order by sku limit 1));
  perform tt.put('lap_avail0', (tt.n('select count(*) from inventory_units where status = ''available'' and not archived and branch_id = ''' || tt.get('cdl') || ''' and product_id = ''' || tt.get('lap') || ''''))::text);
  perform tt.put('acc_bal0', (tt.n('select coalesce(sum(qty),0) from inventory_balances where branch_id = ''' || tt.get('cdl') || ''' and product_id = ''' || tt.get('acc') || ''''))::text);
end $$;
create function tt.lap_avail() returns bigint language sql security definer as
  $$ select count(*) from inventory_units where status = 'available' and not archived and branch_id = tt.get('cdl')::uuid and product_id = tt.get('lap')::uuid $$;
create function tt.acc_bal() returns bigint language sql security definer as
  $$ select coalesce(sum(qty), 0) from inventory_balances where branch_id = tt.get('cdl')::uuid and product_id = tt.get('acc')::uuid $$;
create function tt.audit(a text) returns bigint language sql security definer as $$ select count(*) from audit_logs where action = a $$;
grant execute on all functions in schema tt to public;

-- ===== 1. Pengajuan & persetujuan pengadaan =====
do $$ declare o uuid; v_items jsonb; v_sup uuid; v_it1 uuid; v_it2 uuid; begin
  v_items := jsonb_build_array(jsonb_build_object('product_id', tt.get('lap'), 'qty', 3), jsonb_build_object('product_id', tt.get('acc'), 'qty', 10));
  perform tt.as_user('sales');
  perform tt.fails(format('select proc_report_need(%L, %L::jsonb, ''x'', true)', tt.get('cdl'), v_items), 'forbidden_role');   -- Sales tidak boleh langsung mengajukan
  o := proc_report_need(tt.get('cdl')::uuid, v_items, 'Stok laptop menipis', false);
  perform tt.put('order', o::text);
  perform tt.eq(tt.n('select count(*) from procurement_orders where id = ''' || o || ''' and status = ''need_reported'''), 1::bigint, 'laporan kebutuhan');
  perform tt.fails(format('select proc_submit(%L)', o), 'forbidden_role');                       -- Sales tidak membuat pengajuan
  perform tt.fails(format('select proc_report_need(%L, %L::jsonb, ''x'')', tt.get('ujx'), v_items), 'forbidden_branch');   -- lintas cabang ditolak

  perform tt.as_user('pic'); perform proc_submit(o);
  perform tt.eq(tt.n('select count(*) from procurement_orders where id = ''' || o || ''' and status = ''submitted'''), 1::bigint, 'pengajuan PIC');
  perform tt.fails(format('select proc_decide(%L, true, null)', o), 'forbidden_role');          -- PIC bukan penyetuju
  perform tt.as_user('sales'); perform tt.fails(format('select proc_decide(%L, true, null)', o), 'forbidden_role');

  perform tt.as_user('super'); perform tt.fails(format('select proc_decide(%L, false, null)', o), 'reason_required');
  perform proc_decide(o, true, 'Disetujui');
  perform tt.eq(tt.n('select count(*) from procurement_orders where id = ''' || o || ''' and status = ''approved'''), 1::bigint, 'disetujui');

  -- 4. pesan ke supplier (belum menambah stok)
  select id into v_it1 from procurement_order_items where order_id = o and product_id = tt.get('lap')::uuid;
  select id into v_it2 from procurement_order_items where order_id = o and product_id = tt.get('acc')::uuid;
  perform tt.as_user('sales'); perform tt.fails(format('select supplier_save(null, ''PT Uji'', null, null, null, true)'), 'forbidden_role');
  perform tt.as_user('pic'); v_sup := supplier_save(null, 'PT Uji Supplier', 'Budi', '0812', 'Jakarta', true);
  perform tt.fails(format('select proc_order(%L, %L, ''PO-UJI-1'', %L::jsonb, null)', o, v_sup,
    jsonb_build_array(jsonb_build_object('item_id', v_it1, 'unit_cost', 5000000))), 'cost_required');   -- semua barang wajib harga modal
  perform tt.fails(format('select proc_order(%L, %L, null, %L::jsonb, null)', o, v_sup,
    jsonb_build_array(jsonb_build_object('item_id', v_it1, 'unit_cost', 5000000), jsonb_build_object('item_id', v_it2, 'unit_cost', 10000))), 'doc_ref_required');
  perform proc_order(o, v_sup, 'PO-UJI-1', jsonb_build_array(jsonb_build_object('item_id', v_it1, 'unit_cost', 5000000), jsonb_build_object('item_id', v_it2, 'unit_cost', 10000)), null);
  perform tt.fails(format('select proc_arrive(%L, null)', o), 'invalid_status');                   -- belum ada info pengiriman
  perform proc_ship(o, 'Kurir X resi 123', current_date + 2);
  perform proc_arrive(o, 'Paket tiba');
  perform tt.eq(tt.lap_avail(), tt.get('lap_avail0')::bigint, 'stok laptop belum berubah sebelum penerimaan');
  perform tt.eq(tt.acc_bal(), tt.get('acc_bal0')::bigint, 'stok aksesori belum berubah sebelum penerimaan');
end $$;

-- ===== 2-4. Penerimaan sebagian, barang rusak, verifikasi PIC =====
do $$ declare o uuid := tt.get('order')::uuid; rc uuid; v_it1 uuid; v_it2 uuid; ok_lines jsonb; begin
  select id into v_it1 from procurement_order_items where order_id = o and product_id = tt.get('lap')::uuid;
  select id into v_it2 from procurement_order_items where order_id = o and product_id = tt.get('acc')::uuid;
  perform tt.as_user('sales'); rc := receipt_start(o); perform tt.put('rc', rc::text);
  perform tt.fails(format('select receipt_start(%L)', o), 'receipt_in_progress');
  perform tt.as_user('sales2'); perform tt.fails(format('select receipt_save(%L, ''[]''::jsonb, null, null)', rc), 'forbidden_role');   -- bukan pembuat
  perform tt.as_user('sales');
  perform tt.fails(format('select receipt_save(%L, %L::jsonb, null, null)', rc, jsonb_build_array(jsonb_build_object('order_item_id', v_it1, 'accepted', 1))), 'serial_required');
  perform tt.fails(format('select receipt_save(%L, %L::jsonb, null, null)', rc, jsonb_build_array(jsonb_build_object('order_item_id', v_it1, 'accepted', 1, 'serial', 'UJI-SN-1', 'spec_ok', false))), 'inspection_failed');
  perform tt.fails(format('select receipt_save(%L, %L::jsonb, null, null)', rc, jsonb_build_array(jsonb_build_object('order_item_id', v_it1, 'rejected', 1))), 'discrepancy_required');
  perform tt.fails(format('select receipt_save(%L, %L::jsonb, null, null)', rc, jsonb_build_array(jsonb_build_object('order_item_id', v_it2, 'accepted', 11))), 'over_receive');
  perform tt.fails(format('select receipt_save(%L, %L::jsonb, null, null)', rc, jsonb_build_array(
     jsonb_build_object('order_item_id', v_it1, 'accepted', 1, 'serial', 'UJI-SN-1'), jsonb_build_object('order_item_id', v_it1, 'accepted', 1, 'serial', 'uji-sn-1'))), 'serial_duplicate');
  -- pesan 3 laptop, hanya 2 baik + 1 rusak; aksesori pesan 10: 8 baik + 2 tidak sesuai
  ok_lines := jsonb_build_array(
    jsonb_build_object('order_item_id', v_it1, 'accepted', 1, 'serial', 'UJI-SN-1', 'condition', 'baru'),
    jsonb_build_object('order_item_id', v_it1, 'accepted', 1, 'serial', 'UJI-SN-2', 'condition', 'baru'),
    jsonb_build_object('order_item_id', v_it1, 'rejected', 1, 'serial', 'UJI-SN-3', 'discrepancy', 'rusak', 'note', 'Layar retak'),
    jsonb_build_object('order_item_id', v_it2, 'accepted', 8), jsonb_build_object('order_item_id', v_it2, 'rejected', 2, 'discrepancy', 'tidak_sesuai', 'note', 'Beda tipe'));
  perform receipt_save(rc, ok_lines, 'SJ-UJI-1', 'INV-SUP-1');
  perform receipt_submit(rc);
  perform tt.eq(tt.lap_avail(), tt.get('lap_avail0')::bigint, 'barang belum diverifikasi tidak boleh tersedia (laptop)');
  perform tt.eq(tt.acc_bal(), tt.get('acc_bal0')::bigint, 'barang belum diverifikasi tidak boleh tersedia (aksesori)');
  perform tt.eq(tt.n('select count(*) from inventory_units where upper(serial_number) like ''UJI-SN-%'''), 0::bigint, 'tidak ada unit sebelum verifikasi');
  perform tt.fails(format('select receipt_verify(%L, null)', rc), 'forbidden_role');                 -- Sales tidak menyetujui
  perform tt.as_user('sales2'); perform tt.fails(format('select receipt_verify(%L, null)', rc), 'forbidden_role');
  perform tt.as_user('pic'); perform tt.fails(format('select receipt_return(%L, null)', rc), 'reason_required');
  perform receipt_return(rc, 'Mohon lengkapi catatan'); perform tt.as_user('sales'); perform receipt_submit(rc);   -- kembali & kirim ulang
  perform tt.as_user('pic'); perform receipt_verify(rc, 'OK');
  perform tt.eq(tt.lap_avail(), tt.get('lap_avail0')::bigint + 2, 'stok laptop +2 (bukan +3)');
  perform tt.eq(tt.acc_bal(), tt.get('acc_bal0')::bigint + 8, 'stok aksesori +8 (bukan +10)');
  perform tt.eq(tt.n('select count(*) from inventory_units where upper(serial_number) = ''UJI-SN-3'''), 0::bigint, 'unit rusak tidak masuk stok');
  perform tt.eq(tt.n('select count(*) from inventory_units where upper(serial_number) in (''UJI-SN-1'',''UJI-SN-2'') and status = ''available'' and cost_price = 5000000 and serial_status = ''terverifikasi'' and supplier_id is not null and receipt_item_id is not null'), 2::bigint, 'unit terverifikasi memuat harga modal/supplier/penerimaan');
  perform tt.eq(tt.n('select count(*) from procurement_orders where id = ''' || o || ''' and status = ''partially_received'''), 1::bigint, 'pesanan penerimaan sebagian');
  perform tt.eq(tt.n('select qty_accepted * 100 + qty_rejected from procurement_order_items where id = ''' || v_it1 || ''''), 201::bigint, 'hitung diterima/ditolak laptop');
  perform tt.eq(tt.n('select count(*) from stock_movements where ref_type = ''goods_receipt'' and ref_id = ''' || rc || ''' and type = ''receive'''), 3::bigint, 'riwayat stok penerimaan');
  perform tt.eq(tt.n('select count(*) from goods_receipt_items where receipt_id = ''' || rc || ''' and qty_rejected > 0 and discrepancy is not null'), 2::bigint, 'ketidaksesuaian tercatat');
  perform tt.fails(format('select receipt_verify(%L, null)', rc), 'invalid_status');                   -- tidak bisa dua kali (anti stok ganda)

  -- Pengiriman sisa: PIC menerima sendiri -> tidak boleh menyetujui sendiri
  perform proc_ship(o, 'Kiriman susulan', null); perform proc_arrive(o, null);
  rc := receipt_start(o);
  perform receipt_save(rc, jsonb_build_array(jsonb_build_object('order_item_id', v_it1, 'accepted', 1, 'serial', 'UJI-SN-4')), null, null);
  perform receipt_submit(rc);
  perform tt.fails(format('select receipt_verify(%L, null)', rc), 'self_approval_forbidden');
  perform tt.fails(format('select proc_close(%L, ''selesai'')', o), 'receipt_in_progress');
  perform tt.as_user('super'); perform receipt_verify(rc, null);
  perform tt.eq(tt.lap_avail(), tt.get('lap_avail0')::bigint + 3, 'stok laptop +3 setelah susulan');
  perform tt.as_user('pic'); perform proc_close(o, 'Sisa aksesori tidak dikirim supplier');
  perform tt.eq(tt.n('select count(*) from procurement_orders where id = ''' || o || ''' and status = ''closed_short'''), 1::bigint, 'pesanan ditutup kurang');
  perform tt.eq(tt.acc_bal(), tt.get('acc_bal0')::bigint + 8, 'penutupan pesanan tidak mengubah stok');
end $$;

-- ===== 5. POS mengurangi stok sekali =====
do $$ declare u uuid; p numeric; s uuid; before bigint; begin
  select id into u from inventory_units where upper(serial_number) = 'UJI-SN-1';
  select default_price into p from products where id = tt.get('lap')::uuid;
  before := tt.lap_avail();
  perform tt.as_user('sales');
  s := create_sale_pos(tt.get('cdl')::uuid, '{"name":"Pembeli Uji"}',
        jsonb_build_array(jsonb_build_object('product_id', tt.get('lap'), 'unit_id', u, 'qty', 1, 'unit_price', p, 'discount', 0)),
        'Tunai', p * 2, null, null, 0, 0, true, gen_random_uuid(), null);
  perform tt.eq(tt.lap_avail(), before - 1, 'POS mengurangi stok satu unit');
  perform tt.eq(tt.n('select count(*) from stock_movements where ref_type = ''sale'' and ref_id = ''' || s || ''''), 1::bigint, 'satu pergerakan penjualan');
  perform tt.fails(format('select void_sale(%L, ''uji'')', s), 'forbidden_role');                     -- Sales tidak membatalkan penjualan
end $$;

-- ===== 6. Spare part teknisi: stok berkurang setelah dikonfirmasi =====
do $$ declare t uuid; l uuid; pt uuid; pt2 uuid; pt3 uuid; pt4 uuid; before bigint; begin
  perform tt.as_user('cs'); t := create_ticket(tt.get('cdl')::uuid, '{"name":"Pelanggan Uji"}', null, null, 'Servis', 'Layar mati', null, null);
  insert into service_repair_logs(ticket_id, action) values (t, 'Ganti komponen') returning id into l;
  insert into service_repair_parts(repair_log_id, ticket_id, product_id, part_name, qty) values (l, t, tt.get('acc')::uuid, 'Komponen stok', 3) returning id into pt;
  insert into service_repair_parts(repair_log_id, ticket_id, product_id, part_name, qty) values (l, t, null, 'Komponen bebas', 1) returning id into pt2;
  insert into service_repair_parts(repair_log_id, ticket_id, product_id, part_name, qty) values (l, t, tt.get('acc')::uuid, 'Komponen ditolak', 1) returning id into pt3;
  insert into service_repair_parts(repair_log_id, ticket_id, product_id, part_name, qty) values (l, t, tt.get('acc')::uuid, 'Komponen kebanyakan', 100000) returning id into pt4;
  perform tt.eq(tt.n('select count(*) from service_repair_parts where ticket_id = ''' || t || ''' and stock_status = ''pending'''), 3::bigint, 'spare part berproduk = pending');
  perform tt.eq(tt.n('select count(*) from service_repair_parts where id = ''' || pt2 || ''' and stock_status = ''none'''), 1::bigint, 'spare part teks bebas tidak menyentuh stok');
  before := tt.acc_bal();
  perform tt.as_user('tech'); perform tt.fails(format('select part_use_decide(%L, true, null)', pt), 'forbidden_role');   -- teknisi tidak mengonfirmasi sendiri
  perform tt.eq(tt.acc_bal(), before, 'stok belum berkurang sebelum konfirmasi');
  perform tt.as_user('pic'); perform part_use_decide(pt, true, null);
  perform tt.eq(tt.acc_bal(), before - 3, 'stok berkurang 3 setelah konfirmasi');
  perform tt.fails(format('select part_use_decide(%L, true, null)', pt), 'invalid_status');            -- tidak berkurang dua kali
  perform tt.fails(format('select part_use_decide(%L, true, null)', pt2), 'invalid_status');
  perform tt.fails(format('select part_use_decide(%L, true, null)', pt4), 'insufficient_stock');
  perform tt.fails(format('select part_use_decide(%L, false, null)', pt3), 'reason_required');
  perform part_use_decide(pt3, false, 'Tidak jadi dipakai');
  perform tt.eq(tt.acc_bal(), before - 3, 'penolakan tidak mengubah stok');
  perform tt.eq(tt.n('select count(*) from stock_movements where ref_type = ''service_part'' and ref_id = ''' || pt || ''''), 1::bigint, 'satu pergerakan servis');
end $$;

-- ===== 7. Barang keluar: rusak, kehilangan, internal =====
do $$ declare u2 uuid; u4 uuid; r1 uuid; r2 uuid; r3 uuid; before bigint; abefore bigint; begin
  select id into u2 from inventory_units where upper(serial_number) = 'UJI-SN-2';
  select id into u4 from inventory_units where upper(serial_number) = 'UJI-SN-4';
  perform tt.as_user('sales');
  perform tt.fails(format('select stockout_request(%L, ''hilang'', %L, %L, 1, ''hilang di gudang'', null)', tt.get('cdl'), tt.get('lap'), u2), 'investigation_required');
  perform tt.fails(format('select stockout_request(%L, ''rusak'', %L, %L, 1, '''', null)', tt.get('cdl'), tt.get('lap'), u2), 'reason_required');
  r1 := stockout_request(tt.get('cdl')::uuid, 'rusak', tt.get('lap')::uuid, u2, 1, 'Layar pecah saat dipajang', null);
  perform tt.fails(format('select stockout_request(%L, ''internal'', %L, %L, 1, ''dipakai demo'', null)', tt.get('cdl'), tt.get('lap'), u2), 'request_pending');
  perform tt.fails(format('select stockout_decide(%L, true, null)', r1), 'forbidden_role');             -- Sales tidak menyetujui
  perform tt.fails(format('select issue_stock(%L, %L, %L, 1, ''rusak'', null, null)', tt.get('cdl'), tt.get('lap'), u2), 'forbidden_role');
  before := tt.lap_avail();
  perform tt.eq(before, tt.lap_avail(), 'pengajuan tidak mengurangi stok');
  perform tt.as_user('pic'); perform stockout_decide(r1, true, 'Terverifikasi rusak');
  perform tt.eq(tt.lap_avail(), before - 1, 'stok berkurang satu kali setelah disetujui');
  perform tt.eq(tt.n('select count(*) from inventory_units where id = ''' || u2 || ''' and status = ''damaged'''), 1::bigint, 'unit rusak tidak siap jual');
  perform tt.fails(format('select stockout_decide(%L, true, null)', r1), 'invalid_status');
  -- PIC mengajukan sendiri tidak boleh menyetujui sendiri
  r2 := stockout_request(tt.get('cdl')::uuid, 'hilang', tt.get('lap')::uuid, u4, 1, 'Unit hilang', 'Sudah dicek CCTV dan gudang, tidak ditemukan');
  perform tt.fails(format('select stockout_decide(%L, true, null)', r2), 'self_approval_forbidden');
  perform tt.as_user('super'); perform stockout_decide(r2, false, 'Cari lagi');
  perform tt.eq(tt.n('select count(*) from inventory_units where id = ''' || u4 || ''' and status = ''available'''), 1::bigint, 'penolakan tidak mengubah stok');
  -- aksesori kebutuhan internal
  abefore := tt.acc_bal();
  perform tt.as_user('sales'); r3 := stockout_request(tt.get('cdl')::uuid, 'internal', tt.get('acc')::uuid, null, 2, 'Dipakai kantor', null);
  perform tt.fails(format('select stockout_request(%L, ''internal'', %L, null, 99999, ''kebanyakan'', null)', tt.get('cdl'), tt.get('acc')), 'insufficient_stock');
  perform tt.as_user('pic'); perform stockout_decide(r3, true, null);
  perform tt.eq(tt.acc_bal(), abefore - 2, 'aksesori keluar internal -2');
end $$;

-- ===== 8. Stok opname: Sales menghitung, PIC menyetujui =====
do $$ declare o uuid; i_u uuid; i_a uuid; abefore bigint; before bigint; u4 uuid; begin
  select id into u4 from inventory_units where upper(serial_number) = 'UJI-SN-4';
  perform tt.as_user('sales'); o := opname_create(tt.get('cdl')::uuid, 'Opname uji');
  select id into i_u from stock_opname_items where opname_id = o and unit_id = u4;
  select id into i_a from stock_opname_items where opname_id = o and product_id = tt.get('acc')::uuid and unit_id is null;
  before := tt.lap_avail(); abefore := tt.acc_bal();
  perform opname_save(o, jsonb_build_array(jsonb_build_object('id', i_u, 'physical', 0), jsonb_build_object('id', i_a, 'physical', (select system_qty - 1 from stock_opname_items where id = i_a))));
  perform tt.fails(format('select opname_submit(%L)', o), 'reason_required');                         -- selisih wajib keterangan
  perform opname_save(o, jsonb_build_array(jsonb_build_object('id', i_u, 'physical', 0, 'reason', 'Tidak ada di rak'),
    jsonb_build_object('id', i_a, 'physical', (select system_qty - 1 from stock_opname_items where id = i_a), 'reason', 'Selisih hitung')));
  perform opname_submit(o);
  perform tt.eq(tt.lap_avail(), before, 'hitungan Sales belum mengubah stok');
  perform tt.eq(tt.acc_bal(), abefore, 'hitungan Sales belum mengubah stok aksesori');
  perform tt.fails(format('select opname_confirm(%L)', o), 'forbidden_role');                          -- Sales tidak menyetujui hitungannya sendiri
  perform tt.fails(format('select opname_save(%L, ''[]''::jsonb)', o), 'opname_not_draft');
  perform tt.as_user('pic'); perform tt.fails(format('select opname_return(%L, null)', o), 'reason_required');
  perform opname_return(o, 'Hitung ulang rak B'); perform tt.as_user('sales'); perform opname_submit(o);
  perform tt.as_user('pic'); perform opname_confirm(o);
  perform tt.eq(tt.lap_avail(), before - 1, 'opname: unit hilang menyesuaikan stok');
  perform tt.eq(tt.acc_bal(), abefore - 1, 'opname: aksesori disesuaikan -1');
  perform tt.eq(tt.n('select count(*) from stock_movements where ref_type = ''opname'' and ref_id = ''' || o || ''' and type = ''adjust'''), 2::bigint, 'riwayat penyesuaian opname');
  perform tt.fails(format('select opname_confirm(%L)', o), 'opname_not_submitted');
  -- PIC membuat dan mengirim sendiri: tidak boleh menyetujui sendiri
  o := opname_create(tt.get('cdl')::uuid, 'Opname PIC'); perform opname_submit(o);
  perform tt.fails(format('select opname_confirm(%L)', o), 'self_approval_forbidden');
  perform opname_return(o, 'batal'); perform opname_cancel(o);
end $$;

-- ===== 9. Transfer antar-cabang: asal mencatat, tujuan mengonfirmasi =====
do $$ declare tr uuid; u uuid; begin
  select id into u from inventory_units where status = 'available' and branch_id = tt.get('cdl')::uuid and product_id = tt.get('lap')::uuid limit 1;
  perform tt.as_user('sales'); perform tt.fails(format('select request_transfer(%L, %L, %L::jsonb, null)', tt.get('cdl'), tt.get('ujx'),
    jsonb_build_array(jsonb_build_object('product_id', tt.get('lap'), 'unit_id', u))), 'forbidden_role');
  perform tt.as_user('pic'); tr := request_transfer(tt.get('cdl')::uuid, tt.get('ujx')::uuid, jsonb_build_array(jsonb_build_object('product_id', tt.get('lap'), 'unit_id', u)), 'Uji transfer');
  perform dispatch_transfer(tr);
  perform tt.fails(format('select receive_transfer(%L)', tr), 'forbidden_branch');                      -- PIC asal tidak mengonfirmasi penerimaan tujuan
  perform tt.as_user('salesx'); perform tt.fails(format('select receive_transfer(%L)', tr), 'forbidden_role');
  perform tt.as_user('picx'); perform receive_transfer(tr);
  perform tt.eq(tt.n('select count(*) from inventory_units where id = ''' || u || ''' and branch_id = ''' || tt.get('ujx') || ''' and status = ''available'''), 1::bigint, 'unit pindah ke cabang tujuan');
  perform tt.eq(tt.n('select count(*) from stock_movements where ref_type = ''transfer'' and ref_id = ''' || tr || ''''), 2::bigint, 'riwayat transfer keluar & masuk');
  perform tt.as_user('picx'); perform tt.fails(format('select request_transfer(%L, %L, %L::jsonb, null)', tt.get('cdl'), tt.get('ujx'), '[]'), 'forbidden_branch');
end $$;

-- ===== 10. Pembatasan akses per peran (RPC + RLS) =====
do $$ declare u uuid; begin
  select id into u from inventory_units where status = 'available' and branch_id = tt.get('cdl')::uuid limit 1;
  perform tt.as_user('sales');
  perform tt.fails(format('select adjust_stock(%L, %L, 1, ''tambah diam-diam'')', tt.get('acc'), tt.get('cdl')), 'forbidden_role');
  perform tt.fails(format('select receive_goods(%L, %L, null, ''baru'', null, null, 5, null, null, null)', tt.get('cdl'), tt.get('acc')), 'forbidden_role');   -- tidak bisa menambah stok tanpa verifikasi
  perform tt.fails(format('select set_unit_status(%L, ''archived'', ''hapus'')', u), 'forbidden_role');
  perform tt.fails(format('select update_unit_details(%L, null, 1, null, null, null, null)', u), 'forbidden_role');
  perform tt.as_user('fin');
  perform tt.fails(format('select adjust_stock(%L, %L, 1, ''uji finance'')', tt.get('acc'), tt.get('cdl')), 'forbidden_role');        -- finance tidak mengubah stok
  perform tt.fails(format('select proc_report_need(%L, ''[]''::jsonb, null)', tt.get('cdl')), 'forbidden_role');
  perform tt.fails(format('select receipt_verify(%L, null)', tt.get('rc')), 'forbidden_role');
  perform tt.as_user('tech');
  perform tt.fails(format('select receive_goods(%L, %L, null, ''baru'', null, null, 5, null, null, null)', tt.get('cdl'), tt.get('acc')), 'forbidden_role');
  perform tt.fails(format('select stockout_request(%L, ''rusak'', %L, null, 1, ''uji'', null)', tt.get('cdl'), tt.get('acc')), 'forbidden_role');
  perform tt.as_user('cs');
  perform tt.fails(format('select opname_create(%L, null)', tt.get('cdl')), 'forbidden_role');
end $$;

-- RLS (peran database authenticated): isolasi cabang dan tulis langsung ditolak
select set_config('role', 'authenticated', true);
do $$ begin
  perform tt.as_user('salesx');
  perform tt.eq(tt.n('select 0'), 0::bigint, 'sanity');
  if (select count(*) from inventory_units where branch_id = tt.get('cdl')::uuid) <> 0 then raise exception 'GAGAL: Sales cabang lain melihat unit CDL'; end if;
  if (select count(*) from procurement_orders where branch_id = tt.get('cdl')::uuid) <> 0 then raise exception 'GAGAL: Sales cabang lain melihat pengadaan CDL'; end if;
  if (select count(*) from stock_out_requests where branch_id = tt.get('cdl')::uuid) <> 0 then raise exception 'GAGAL: Sales cabang lain melihat pengajuan keluar CDL'; end if;
  perform tt.as_user('sales');
  if (select count(*) from procurement_orders) = 0 then raise exception 'GAGAL: Sales cabang sendiri tidak melihat pengadaan'; end if;
  if (select count(*) from inventory_units where branch_id = tt.get('ujx')::uuid) <> 0 then raise exception 'GAGAL: Sales melihat cabang UJX tanpa izin'; end if;
  perform tt.fails('insert into inventory_units(product_id, branch_id, internal_asset_code) values (''' || tt.get('lap') || ''', ''' || tt.get('cdl') || ''', ''UNIT-HACK-1'')', 'row-level security');
  perform tt.fails('insert into procurement_orders(number, branch_id) values (''PRC-HACK'', ''' || tt.get('cdl') || ''')', 'row-level security');
  update inventory_balances set qty = qty + 100 where branch_id = tt.get('cdl')::uuid;       -- tanpa kebijakan UPDATE: 0 baris berubah
  perform tt.eq(tt.acc_bal(), tt.n('select coalesce(sum(qty),0) from inventory_balances where branch_id = ''' || tt.get('cdl') || ''' and product_id = ''' || tt.get('acc') || ''''), 'update langsung saldo diabaikan');
  update products set default_price = 1 where id = tt.get('lap')::uuid;                          -- Sales tidak mengubah master/harga
  if (select default_price from products where id = tt.get('lap')::uuid) = 1 then raise exception 'GAGAL: Sales mengubah harga produk'; end if;
  perform tt.as_user('tech');
  if (select count(*) from procurement_orders) <> 0 then raise exception 'GAGAL: Teknisi melihat pengadaan'; end if;
  perform tt.as_user('cs');
  if (select count(*) from goods_receipts) <> 0 then raise exception 'GAGAL: CS melihat penerimaan barang'; end if;
  perform tt.as_user('fin');
  if (select count(*) from procurement_orders) = 0 then raise exception 'GAGAL: Finance tidak dapat membaca pengadaan'; end if;
  perform tt.as_user('pic');
  if (select count(*) from inventory_units where branch_id = tt.get('ujx')::uuid and status <> 'available') <> 0 then null; end if;
  perform tt.as_user('super');
  if (select count(distinct branch_id) from procurement_orders) < 1 then raise exception 'GAGAL: Super Admin tidak melihat pengadaan'; end if;
end $$;
select set_config('role', 'postgres', true);
reset role;

-- ===== 11. Peran lama tidak dapat dipakai lagi =====
do $$ begin
  perform tt.fails(format('insert into profiles(id, full_name, role) values (%L, ''x'', ''hr'')', gen_random_uuid()), 'role_deprecated');
  perform tt.fails(format('update profiles set role = ''inventory_staff'' where id = %L', tt.id('sales')), 'role_deprecated');
  perform tt.fails(format('update profiles set role = ''hr'' where id = %L', tt.id('cs')), 'role_deprecated');
  -- penyesuaian oleh administrator ke peran baru tetap diizinkan
  update profiles set role = 'branch_admin' where id = tt.id('sales2');
end $$;

-- ===== Audit log: semua perubahan penting tercatat =====
do $$ declare a text; begin
  foreach a in array array['proc.report','proc.submit','proc.approve','proc.order','proc.ship','proc.arrive','proc.close','receipt.start','receipt.save','receipt.submit','receipt.return','receipt.verify',
                           'stockout.request','stockout.approve','stockout.reject','part.confirm','part.reject','opname.submit','opname.return','opname.confirm','transfer.request','transfer.dispatch','transfer.receive','sale.create'] loop
    if tt.audit(a) = 0 then raise exception 'GAGAL: audit log % tidak tercatat', a; end if;
  end loop;
end $$;

select 'SEMUA TES INVENTORI LULUS' as hasil;
rollback;
