-- INV-2: Alur Pengadaan & Penerimaan Barang.
-- Jalankan SETELAH INV-1. Aman diulang. Hanya MENAMBAH tabel/kolom/fungsi; tidak mengubah atau menghapus data lama.
--
-- Alur (status order):
--  need_reported -> submitted -> approved -> ordered -> shipped -> arrived -> (receipt) -> partially_received | completed
--  cabang jalan keluar: rejected (ditolak), cancelled (dibatalkan), closed_short (ditutup walau kurang)
-- Status penerimaan: draft (Sales mengisi) -> submitted (menunggu PIC) -> verified (stok bertambah)
-- STOK HANYA BERTAMBAH di receipt_verify(); pesanan, pengiriman, dan penerimaan yang belum diverifikasi tidak menyentuh stok.

-- ===== Tabel =====
create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) >= 2),
  contact text, phone text, address text,
  active boolean not null default true,
  created_by uuid references profiles(id),
  created_at timestamptz not null default now()
);
create unique index if not exists suppliers_name_uq on suppliers (lower(btrim(name)));

create table if not exists procurement_orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  branch_id uuid not null references branches(id),
  status text not null default 'need_reported' check (status in
    ('need_reported','submitted','approved','rejected','ordered','shipped','arrived','partially_received','completed','closed_short','cancelled')),
  supplier_id uuid references suppliers(id),
  need_note text,
  reported_by uuid references profiles(id), reported_at timestamptz not null default now(),
  submitted_by uuid references profiles(id), submitted_at timestamptz,
  decided_by uuid references profiles(id), decided_at timestamptz, decision_note text,
  ordered_by uuid references profiles(id), ordered_at timestamptz, order_doc_ref text, order_note text,
  shipping_info text, eta date, shipped_by uuid references profiles(id), shipped_at timestamptz,
  arrived_by uuid references profiles(id), arrived_at timestamptz, arrival_note text,
  closed_by uuid references profiles(id), closed_at timestamptz, close_reason text,
  data_origin data_origin not null default 'real',
  created_at timestamptz not null default now()
);
create index if not exists procurement_orders_branch_idx on procurement_orders (branch_id, status, created_at desc);

create table if not exists procurement_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references procurement_orders(id),
  product_id uuid not null references products(id),
  qty_requested int not null check (qty_requested > 0),
  qty_ordered int check (qty_ordered is null or qty_ordered > 0),
  unit_cost numeric(14,2) check (unit_cost is null or unit_cost >= 0),
  note text,
  qty_accepted int not null default 0 check (qty_accepted >= 0),   -- jumlah yang SUDAH diverifikasi masuk stok
  qty_rejected int not null default 0 check (qty_rejected >= 0),   -- jumlah ketidaksesuaian terverifikasi
  unique (order_id, product_id)
);
create index if not exists procurement_order_items_order_idx on procurement_order_items (order_id);

create table if not exists goods_receipts (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  order_id uuid not null references procurement_orders(id),
  branch_id uuid not null references branches(id),
  status text not null default 'draft' check (status in ('draft','submitted','verified')),
  delivery_note_no text, supplier_invoice_no text,
  received_by uuid references profiles(id), received_at timestamptz not null default now(),
  submitted_at timestamptz,
  verified_by uuid references profiles(id), verified_at timestamptz,
  review_note text,
  data_origin data_origin not null default 'real',
  created_at timestamptz not null default now()
);
create unique index if not exists goods_receipts_open_uq on goods_receipts (order_id) where status in ('draft','submitted');
create index if not exists goods_receipts_branch_idx on goods_receipts (branch_id, status, created_at desc);

create table if not exists goods_receipt_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references goods_receipts(id) on delete cascade,
  order_item_id uuid not null references procurement_order_items(id),
  product_id uuid not null references products(id),
  serial_number text,
  qty_accepted int not null default 0 check (qty_accepted >= 0),
  qty_rejected int not null default 0 check (qty_rejected >= 0),
  condition unit_condition not null default 'baru',
  spec_ok boolean not null default true,
  complete_ok boolean not null default true,
  discrepancy text check (discrepancy is null or discrepancy in ('rusak','tidak_sesuai','spesifikasi_beda','tidak_lengkap','lainnya')),
  note text,
  unit_cost numeric(14,2),
  unit_id uuid references inventory_units(id),
  check (qty_accepted + qty_rejected > 0 and (qty_accepted = 0 or qty_rejected = 0)),
  check (qty_rejected = 0 or discrepancy is not null)
);
create index if not exists goods_receipt_items_receipt_idx on goods_receipt_items (receipt_id);

-- Jejak sumber unit di stok (untuk telusur dokumen pesanan, supplier, harga modal).
alter table inventory_units add column if not exists supplier_id uuid references suppliers(id);
alter table inventory_units add column if not exists receipt_item_id uuid references goods_receipt_items(id);

-- ===== RLS: baca sesuai cabang & peran; TIDAK ada kebijakan tulis (semua lewat fungsi di bawah) =====
alter table suppliers enable row level security;
alter table procurement_orders enable row level security;
alter table procurement_order_items enable row level security;
alter table goods_receipts enable row level security;
alter table goods_receipt_items enable row level security;

drop policy if exists suppliers_sel on suppliers;
create policy suppliers_sel on suppliers for select to authenticated
  using (has_role(array['super_admin','branch_admin','sales','finance']::app_role[]));
drop policy if exists proc_orders_sel on procurement_orders;
create policy proc_orders_sel on procurement_orders for select to authenticated
  using (can_access_branch(branch_id) and has_role(array['super_admin','branch_admin','sales','finance']::app_role[]));
drop policy if exists proc_items_sel on procurement_order_items;
create policy proc_items_sel on procurement_order_items for select to authenticated
  using (exists (select 1 from procurement_orders o where o.id = order_id));
drop policy if exists receipts_sel on goods_receipts;
create policy receipts_sel on goods_receipts for select to authenticated
  using (can_access_branch(branch_id) and has_role(array['super_admin','branch_admin','sales','finance']::app_role[]));
drop policy if exists receipt_items_sel on goods_receipt_items;
create policy receipt_items_sel on goods_receipt_items for select to authenticated
  using (exists (select 1 from goods_receipts r where r.id = receipt_id));

-- ===== Fungsi =====
create or replace function supplier_save(p_id uuid, p_name text, p_contact text, p_phone text, p_address text, p_active boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if auth_role()::text not in ('super_admin', 'branch_admin') then raise exception 'forbidden_role' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) < 2 then raise exception 'invalid_supplier'; end if;
  begin
    if p_id is null then
      insert into suppliers(name, contact, phone, address, active, created_by)
      values (btrim(p_name), nullif(btrim(coalesce(p_contact, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''),
              nullif(btrim(coalesce(p_address, '')), ''), coalesce(p_active, true), auth.uid()) returning id into v_id;
    else
      update suppliers set name = btrim(p_name), contact = nullif(btrim(coalesce(p_contact, '')), ''),
             phone = nullif(btrim(coalesce(p_phone, '')), ''), address = nullif(btrim(coalesce(p_address, '')), ''),
             active = coalesce(p_active, active)
       where id = p_id returning id into v_id;
      if v_id is null then raise exception 'supplier_not_found'; end if;
    end if;
  exception when unique_violation then raise exception 'supplier_duplicate';
  end;
  perform log_audit(null, case when p_id is null then 'supplier.create' else 'supplier.update' end, 'suppliers', v_id,
                    jsonb_build_object('name', btrim(p_name), 'active', coalesce(p_active, true)));
  return v_id;
end $$;

-- 1) Sales (atau PIC) melaporkan kebutuhan. PIC boleh langsung mengajukan (p_submit = true).
create or replace function proc_report_need(p_branch uuid, p_items jsonb, p_note text, p_submit boolean default false)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_b branches%rowtype; v_id uuid; v_no text; v_day text; v_it jsonb; v_pid uuid; v_qty int; v_seen uuid[] := '{}'; v_n int := 0;
begin
  perform assert_access(p_branch, array['super_admin','branch_admin','sales']::app_role[]);
  if coalesce(p_submit, false) and auth_role()::text = 'sales' then raise exception 'forbidden_role' using errcode = '42501'; end if;
  select * into v_b from branches where id = p_branch and active;
  if not found then raise exception 'branch_not_found'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then raise exception 'invalid_items'; end if;
  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_no := 'PRC-' || v_day || '-' || lpad(next_number('PRC-' || v_day)::text, 4, '0');
  insert into procurement_orders(number, branch_id, status, need_note, reported_by, submitted_by, submitted_at, data_origin)
  values (v_no, p_branch, case when coalesce(p_submit, false) then 'submitted' else 'need_reported' end,
          nullif(btrim(coalesce(p_note, '')), ''), auth.uid(),
          case when coalesce(p_submit, false) then auth.uid() end, case when coalesce(p_submit, false) then now() end, v_b.data_origin)
  returning id into v_id;
  for v_it in select * from jsonb_array_elements(p_items) loop
    v_pid := (v_it ->> 'product_id')::uuid;
    v_qty := (v_it ->> 'qty')::int;
    if v_qty is null or v_qty <= 0 or v_qty > 100000 then raise exception 'invalid_qty'; end if;
    if v_pid = any (v_seen) then raise exception 'invalid_items'; end if;
    if not exists (select 1 from products where id = v_pid and not archived) then raise exception 'product_not_found'; end if;
    v_seen := v_seen || v_pid;
    insert into procurement_order_items(order_id, product_id, qty_requested, note)
    values (v_id, v_pid, v_qty, nullif(btrim(coalesce(v_it ->> 'note', '')), ''));
    v_n := v_n + 1;
  end loop;
  perform log_audit(p_branch, case when coalesce(p_submit, false) then 'proc.submit' else 'proc.report' end, 'procurement_orders', v_id,
                    jsonb_build_object('number', v_no, 'items', v_n));
  return v_id;
end $$;

-- 2) PIC memeriksa kebutuhan dan membuat pengajuan (boleh menyesuaikan daftar barang).
create or replace function proc_submit(p_order uuid, p_items jsonb default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_o procurement_orders%rowtype; v_it jsonb; v_pid uuid; v_qty int; v_seen uuid[] := '{}'; v_before jsonb;
begin
  select * into v_o from procurement_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin','branch_admin']::app_role[]);
  if v_o.status <> 'need_reported' then raise exception 'invalid_status'; end if;
  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then raise exception 'invalid_items'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'qty', qty_requested)), '[]'::jsonb) into v_before
      from procurement_order_items where order_id = p_order;
    delete from procurement_order_items where order_id = p_order;
    for v_it in select * from jsonb_array_elements(p_items) loop
      v_pid := (v_it ->> 'product_id')::uuid; v_qty := (v_it ->> 'qty')::int;
      if v_qty is null or v_qty <= 0 or v_qty > 100000 then raise exception 'invalid_qty'; end if;
      if v_pid = any (v_seen) then raise exception 'invalid_items'; end if;
      if not exists (select 1 from products where id = v_pid and not archived) then raise exception 'product_not_found'; end if;
      v_seen := v_seen || v_pid;
      insert into procurement_order_items(order_id, product_id, qty_requested, note)
      values (p_order, v_pid, v_qty, nullif(btrim(coalesce(v_it ->> 'note', '')), ''));
    end loop;
  end if;
  update procurement_orders set status = 'submitted', submitted_by = auth.uid(), submitted_at = now(),
         need_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), need_note) where id = p_order;
  perform log_audit(v_o.branch_id, 'proc.submit', 'procurement_orders', p_order,
                    jsonb_build_object('number', v_o.number, 'items_before', v_before));
end $$;

-- 3) CEO / pihak berwenang (Super Admin) menyetujui atau menolak.
create or replace function proc_decide(p_order uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o procurement_orders%rowtype;
begin
  select * into v_o from procurement_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin']::app_role[]);
  if v_o.status <> 'submitted' then raise exception 'invalid_status'; end if;
  if not coalesce(p_approve, false) and (p_note is null or length(btrim(p_note)) < 3) then raise exception 'reason_required'; end if;
  update procurement_orders set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_order;
  perform log_audit(v_o.branch_id, case when p_approve then 'proc.approve' else 'proc.reject' end, 'procurement_orders', p_order,
                    jsonb_build_object('number', v_o.number, 'note', p_note, 'self', v_o.submitted_by = auth.uid()));
end $$;

-- 4) PIC meneruskan pesanan ke supplier: supplier, nomor dokumen pesanan, harga modal per barang.
-- p_lines: [{"item_id": uuid, "qty": int (opsional, <= jumlah disetujui), "unit_cost": number}]
create or replace function proc_order(p_order uuid, p_supplier uuid, p_doc_ref text, p_lines jsonb, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o procurement_orders%rowtype; v_l jsonb; v_it procurement_order_items%rowtype; v_qty int; v_cost numeric; v_done uuid[] := '{}'; v_cnt int;
begin
  select * into v_o from procurement_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin','branch_admin']::app_role[]);
  if v_o.status <> 'approved' then raise exception 'invalid_status'; end if;
  if not exists (select 1 from suppliers where id = p_supplier and active) then raise exception 'supplier_not_found'; end if;
  if p_doc_ref is null or length(btrim(p_doc_ref)) < 2 then raise exception 'doc_ref_required'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'invalid_items'; end if;
  for v_l in select * from jsonb_array_elements(p_lines) loop
    select * into v_it from procurement_order_items where id = (v_l ->> 'item_id')::uuid and order_id = p_order for update;
    if not found then raise exception 'invalid_items'; end if;
    v_cost := (v_l ->> 'unit_cost')::numeric;
    v_qty := coalesce((v_l ->> 'qty')::int, v_it.qty_requested);
    if v_cost is null or v_cost < 0 then raise exception 'cost_required'; end if;
    if v_qty <= 0 or v_qty > v_it.qty_requested then raise exception 'invalid_qty'; end if;
    update procurement_order_items set qty_ordered = v_qty, unit_cost = v_cost where id = v_it.id;
    v_done := v_done || v_it.id;
  end loop;
  select count(*) into v_cnt from procurement_order_items where order_id = p_order and not (id = any (v_done));
  if v_cnt > 0 then raise exception 'cost_required'; end if;      -- semua barang wajib punya harga modal
  update procurement_orders set status = 'ordered', supplier_id = p_supplier, order_doc_ref = btrim(p_doc_ref),
         order_note = nullif(btrim(coalesce(p_note, '')), ''), ordered_by = auth.uid(), ordered_at = now() where id = p_order;
  perform log_audit(v_o.branch_id, 'proc.order', 'procurement_orders', p_order,
                    jsonb_build_object('number', v_o.number, 'supplier', p_supplier, 'doc', btrim(p_doc_ref)));
end $$;

-- 5) Supplier menginformasikan pengiriman (dicatat PIC). Dapat dicatat lagi untuk sisa pengiriman.
create or replace function proc_ship(p_order uuid, p_info text, p_eta date) returns void
language plpgsql security definer set search_path = public as $$
declare v_o procurement_orders%rowtype;
begin
  select * into v_o from procurement_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin','branch_admin']::app_role[]);
  if v_o.status not in ('ordered', 'partially_received') then raise exception 'invalid_status'; end if;
  if p_info is null or length(btrim(p_info)) < 3 then raise exception 'info_required'; end if;
  update procurement_orders set status = 'shipped', shipping_info = btrim(p_info), eta = p_eta, shipped_by = auth.uid(), shipped_at = now() where id = p_order;
  perform log_audit(v_o.branch_id, 'proc.ship', 'procurement_orders', p_order, jsonb_build_object('number', v_o.number, 'info', btrim(p_info), 'eta', p_eta));
end $$;

-- 6) PIC menginformasikan kedatangan barang kepada Sales Toko.
create or replace function proc_arrive(p_order uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o procurement_orders%rowtype;
begin
  select * into v_o from procurement_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin','branch_admin']::app_role[]);
  if v_o.status <> 'shipped' then raise exception 'invalid_status'; end if;
  update procurement_orders set status = 'arrived', arrived_by = auth.uid(), arrived_at = now(), arrival_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_order;
  perform log_audit(v_o.branch_id, 'proc.arrive', 'procurement_orders', p_order, jsonb_build_object('number', v_o.number));
end $$;

create or replace function proc_cancel(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o procurement_orders%rowtype;
begin
  select * into v_o from procurement_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin','branch_admin']::app_role[]);
  if v_o.status not in ('need_reported', 'submitted', 'approved', 'ordered') then raise exception 'invalid_status'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'reason_required'; end if;
  update procurement_orders set status = 'cancelled', closed_by = auth.uid(), closed_at = now(), close_reason = btrim(p_reason) where id = p_order;
  perform log_audit(v_o.branch_id, 'proc.cancel', 'procurement_orders', p_order, jsonb_build_object('number', v_o.number, 'reason', btrim(p_reason)));
end $$;

-- Tutup pesanan yang kurang (sisa barang tidak akan dikirim). Stok tidak berubah.
create or replace function proc_close(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o procurement_orders%rowtype;
begin
  select * into v_o from procurement_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin','branch_admin']::app_role[]);
  if v_o.status not in ('shipped', 'arrived', 'partially_received') then raise exception 'invalid_status'; end if;
  if exists (select 1 from goods_receipts where order_id = p_order and status in ('draft', 'submitted')) then raise exception 'receipt_in_progress'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'reason_required'; end if;
  update procurement_orders set status = 'closed_short', closed_by = auth.uid(), closed_at = now(), close_reason = btrim(p_reason) where id = p_order;
  perform log_audit(v_o.branch_id, 'proc.close', 'procurement_orders', p_order, jsonb_build_object('number', v_o.number, 'reason', btrim(p_reason)));
end $$;

-- 7) Sales memulai penerimaan (setelah PIC menginformasikan kedatangan).
create or replace function receipt_start(p_order uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_o procurement_orders%rowtype; v_id uuid; v_no text; v_day text;
begin
  select * into v_o from procurement_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin','branch_admin','sales']::app_role[]);
  if v_o.status <> 'arrived' then raise exception 'invalid_status'; end if;
  if exists (select 1 from goods_receipts where order_id = p_order and status in ('draft', 'submitted')) then raise exception 'receipt_in_progress'; end if;
  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_no := 'GRN-' || v_day || '-' || lpad(next_number('GRN-' || v_day)::text, 4, '0');
  insert into goods_receipts(number, order_id, branch_id, received_by, data_origin)
  values (v_no, p_order, v_o.branch_id, auth.uid(), v_o.data_origin) returning id into v_id;
  perform log_audit(v_o.branch_id, 'receipt.start', 'goods_receipts', v_id, jsonb_build_object('number', v_no, 'order', v_o.number));
  return v_id;
end $$;

-- Simpan hasil pemeriksaan Sales (mengganti seluruh baris draft). Belum menyentuh stok.
-- p_lines: [{"order_item_id": uuid, "serial": text, "accepted": int, "rejected": int, "condition": text,
--            "spec_ok": bool, "complete_ok": bool, "discrepancy": text, "note": text}]
-- Laptop berseri: satu baris = satu unit (accepted 1 + serial, ATAU rejected 1 + jenis ketidaksesuaian).
create or replace function receipt_save(p_receipt uuid, p_lines jsonb, p_delivery_note text, p_invoice text) returns void
language plpgsql security definer set search_path = public as $$
declare v_r goods_receipts%rowtype; v_l jsonb; v_it procurement_order_items%rowtype; v_p products%rowtype;
        v_acc int; v_rej int; v_serial text; v_cond unit_condition; v_spec boolean; v_comp boolean; v_disc text; v_note text; v_seen text[] := '{}'; v_n int := 0; v_rem int; v_x record;
begin
  select * into v_r from goods_receipts where id = p_receipt for update;
  if not found then raise exception 'receipt_not_found'; end if;
  perform assert_access(v_r.branch_id, array['super_admin','branch_admin','sales']::app_role[]);
  if v_r.status <> 'draft' then raise exception 'invalid_status'; end if;
  if v_r.received_by is distinct from auth.uid() and auth_role()::text not in ('super_admin', 'branch_admin') then raise exception 'forbidden_role' using errcode = '42501'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 500 then raise exception 'invalid_items'; end if;
  delete from goods_receipt_items where receipt_id = p_receipt;
  for v_l in select * from jsonb_array_elements(p_lines) loop
    v_acc := coalesce((v_l ->> 'accepted')::int, 0); v_rej := coalesce((v_l ->> 'rejected')::int, 0);
    if v_acc = 0 and v_rej = 0 then continue; end if;
    if v_acc < 0 or v_rej < 0 then raise exception 'invalid_qty'; end if;
    select * into v_it from procurement_order_items where id = (v_l ->> 'order_item_id')::uuid and order_id = v_r.order_id;
    if not found then raise exception 'invalid_items'; end if;
    select * into v_p from products where id = v_it.product_id;
    v_serial := nullif(upper(btrim(coalesce(v_l ->> 'serial', ''))), '');
    v_cond := coalesce(nullif(v_l ->> 'condition', ''), 'baru')::unit_condition;
    v_spec := coalesce((v_l ->> 'spec_ok')::boolean, true); v_comp := coalesce((v_l ->> 'complete_ok')::boolean, true);
    v_disc := nullif(v_l ->> 'discrepancy', ''); v_note := nullif(btrim(coalesce(v_l ->> 'note', '')), '');
    if v_p.tracking = 'serialized' and v_acc + v_rej <> 1 then raise exception 'serialized_qty_must_be_1'; end if;
    if v_acc > 0 and (not v_spec or not v_comp or v_cond = 'perlu_perbaikan') then raise exception 'inspection_failed'; end if;
    if v_rej > 0 and v_disc is null then raise exception 'discrepancy_required'; end if;
    if v_rej > 0 and v_disc = 'lainnya' and v_note is null then raise exception 'reason_required'; end if;
    if v_p.tracking = 'serialized' and v_acc = 1 then
      if v_serial is null then raise exception 'serial_required'; end if;
      if v_serial = any (v_seen) then raise exception 'serial_duplicate'; end if;
      if exists (select 1 from inventory_units where upper(serial_number) = v_serial) then raise exception 'serial_duplicate'; end if;
      if exists (select 1 from goods_receipt_items i join goods_receipts g on g.id = i.receipt_id
                  where g.status in ('draft', 'submitted') and g.id <> p_receipt and upper(i.serial_number) = v_serial and i.qty_accepted > 0) then
        raise exception 'serial_duplicate';
      end if;
      v_seen := v_seen || v_serial;
    end if;
    if v_acc > 0 then
      insert into goods_receipt_items(receipt_id, order_item_id, product_id, serial_number, qty_accepted, condition, spec_ok, complete_ok, note, unit_cost)
      values (p_receipt, v_it.id, v_it.product_id, case when v_p.tracking = 'serialized' then v_serial end, v_acc, v_cond, true, true, v_note, v_it.unit_cost);
      v_n := v_n + 1;
    end if;
    if v_rej > 0 then
      insert into goods_receipt_items(receipt_id, order_item_id, product_id, serial_number, qty_rejected, condition, spec_ok, complete_ok, discrepancy, note, unit_cost)
      values (p_receipt, v_it.id, v_it.product_id, case when v_p.tracking = 'serialized' then v_serial end, v_rej, v_cond, v_spec, v_comp, v_disc, v_note, v_it.unit_cost);
      v_n := v_n + 1;
    end if;
  end loop;
  -- Jumlah diterima + ditolak per barang tidak boleh melebihi sisa pesanan.
  for v_x in
    select oi.id, oi.qty_ordered, oi.qty_accepted as done, coalesce(sum(gi.qty_accepted + gi.qty_rejected), 0)::int as now_qty
      from procurement_order_items oi left join goods_receipt_items gi on gi.order_item_id = oi.id and gi.receipt_id = p_receipt
     where oi.order_id = v_r.order_id group by oi.id
  loop
    v_rem := coalesce(v_x.qty_ordered, 0) - v_x.done;
    if v_x.now_qty > v_rem then raise exception 'over_receive'; end if;
  end loop;
  update goods_receipts set delivery_note_no = nullif(btrim(coalesce(p_delivery_note, '')), ''), supplier_invoice_no = nullif(btrim(coalesce(p_invoice, '')), '') where id = p_receipt;
  perform log_audit(v_r.branch_id, 'receipt.save', 'goods_receipts', p_receipt, jsonb_build_object('number', v_r.number, 'lines', v_n));
end $$;

-- Sales mengirim hasil pemeriksaan untuk diverifikasi PIC. Stok belum bertambah.
create or replace function receipt_submit(p_receipt uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_r goods_receipts%rowtype;
begin
  select * into v_r from goods_receipts where id = p_receipt for update;
  if not found then raise exception 'receipt_not_found'; end if;
  perform assert_access(v_r.branch_id, array['super_admin','branch_admin','sales']::app_role[]);
  if v_r.status <> 'draft' then raise exception 'invalid_status'; end if;
  if v_r.received_by is distinct from auth.uid() and auth_role()::text not in ('super_admin', 'branch_admin') then raise exception 'forbidden_role' using errcode = '42501'; end if;
  if not exists (select 1 from goods_receipt_items where receipt_id = p_receipt) then raise exception 'empty_receipt'; end if;
  update goods_receipts set status = 'submitted', submitted_at = now(), review_note = null where id = p_receipt;
  perform log_audit(v_r.branch_id, 'receipt.submit', 'goods_receipts', p_receipt, jsonb_build_object('number', v_r.number));
end $$;

-- PIC mengembalikan ke Sales untuk diperbaiki.
create or replace function receipt_return(p_receipt uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_r goods_receipts%rowtype;
begin
  select * into v_r from goods_receipts where id = p_receipt for update;
  if not found then raise exception 'receipt_not_found'; end if;
  perform assert_access(v_r.branch_id, array['super_admin','branch_admin']::app_role[]);
  if v_r.status <> 'submitted' then raise exception 'invalid_status'; end if;
  if p_note is null or length(btrim(p_note)) < 3 then raise exception 'reason_required'; end if;
  update goods_receipts set status = 'draft', review_note = btrim(p_note) where id = p_receipt;
  perform log_audit(v_r.branch_id, 'receipt.return', 'goods_receipts', p_receipt, jsonb_build_object('number', v_r.number, 'note', btrim(p_note)));
end $$;

-- 9-10) PIC memverifikasi: HANYA di sini barang yang diterima masuk stok tersedia.
create or replace function receipt_verify(p_receipt uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_r goods_receipts%rowtype; v_o procurement_orders%rowtype; v_b branches%rowtype; v_i goods_receipt_items%rowtype; v_p products%rowtype;
        v_sup text; v_uid uuid; v_code text; v_acc int := 0; v_rej int := 0; v_open int; v_ref text;
begin
  select * into v_r from goods_receipts where id = p_receipt for update;
  if not found then raise exception 'receipt_not_found'; end if;
  perform assert_access(v_r.branch_id, array['super_admin','branch_admin']::app_role[]);
  if v_r.status <> 'submitted' then raise exception 'invalid_status'; end if;
  if v_r.received_by = auth.uid() and auth_role()::text <> 'super_admin' then raise exception 'self_approval_forbidden' using errcode = '42501'; end if;
  select * into v_o from procurement_orders where id = v_r.order_id for update;
  if v_o.status <> 'arrived' then raise exception 'invalid_status'; end if;
  select * into v_b from branches where id = v_r.branch_id;
  select name into v_sup from suppliers where id = v_o.supplier_id;
  v_ref := v_r.number || ' / ' || v_o.number;
  for v_i in select * from goods_receipt_items where receipt_id = p_receipt order by id loop
    if v_i.qty_rejected > 0 then
      update procurement_order_items set qty_rejected = qty_rejected + v_i.qty_rejected where id = v_i.order_item_id;
      v_rej := v_rej + v_i.qty_rejected;
      continue;     -- ketidaksesuaian: dicatat, TIDAK masuk stok siap jual
    end if;
    select * into v_p from products where id = v_i.product_id;
    if v_p.tracking = 'serialized' then
      v_code := 'UNIT-' || v_b.code || '-' || lpad(next_number('UNIT-' || v_b.code)::text, 6, '0');
      begin
        insert into inventory_units(product_id, branch_id, internal_asset_code, serial_number, serial_status, status, condition,
                                    received_at, cost_price, notes, supplier_id, receipt_item_id, data_origin)
        values (v_i.product_id, v_r.branch_id, v_code, v_i.serial_number, 'terverifikasi', 'available', v_i.condition,
                today_wib(), v_i.unit_cost, 'Pengadaan ' || v_o.number || ' / ' || v_r.number, v_o.supplier_id, v_i.id, v_b.data_origin)
        returning id into v_uid;
      exception when unique_violation then raise exception 'serial_duplicate';
      end;
      update goods_receipt_items set unit_id = v_uid where id = v_i.id;
      insert into stock_movements(branch_id, product_id, unit_id, type, qty, ref_type, ref_id, reason, actor_id, data_origin, ref_no, supplier, note)
      values (v_r.branch_id, v_i.product_id, v_uid, 'receive', 1, 'goods_receipt', p_receipt, 'Penerimaan pengadaan terverifikasi',
              auth.uid(), v_b.data_origin, v_ref, v_sup, v_i.note);
    else
      insert into inventory_balances(product_id, branch_id, qty) values (v_i.product_id, v_r.branch_id, v_i.qty_accepted)
      on conflict (product_id, branch_id) do update set qty = inventory_balances.qty + excluded.qty;
      insert into stock_movements(branch_id, product_id, type, qty, ref_type, ref_id, reason, actor_id, data_origin, ref_no, supplier, note)
      values (v_r.branch_id, v_i.product_id, 'receive', v_i.qty_accepted, 'goods_receipt', p_receipt, 'Penerimaan pengadaan terverifikasi',
              auth.uid(), v_b.data_origin, v_ref, v_sup, v_i.note);
    end if;
    update procurement_order_items set qty_accepted = qty_accepted + v_i.qty_accepted where id = v_i.order_item_id;
    v_acc := v_acc + v_i.qty_accepted;
  end loop;
  update goods_receipts set status = 'verified', verified_by = auth.uid(), verified_at = now(), review_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_receipt;
  select count(*) into v_open from procurement_order_items where order_id = v_o.id and qty_accepted < coalesce(qty_ordered, 0);
  update procurement_orders set status = case when v_open = 0 then 'completed' else 'partially_received' end where id = v_o.id;
  perform log_audit(v_r.branch_id, 'receipt.verify', 'goods_receipts', p_receipt,
                    jsonb_build_object('number', v_r.number, 'order', v_o.number, 'accepted', v_acc, 'rejected', v_rej, 'self', v_r.received_by = auth.uid()));
end $$;

-- ===== Hak eksekusi =====
revoke execute on function supplier_save(uuid, text, text, text, text, boolean), proc_report_need(uuid, jsonb, text, boolean),
  proc_submit(uuid, jsonb, text), proc_decide(uuid, boolean, text), proc_order(uuid, uuid, text, jsonb, text), proc_ship(uuid, text, date),
  proc_arrive(uuid, text), proc_cancel(uuid, text), proc_close(uuid, text), receipt_start(uuid), receipt_save(uuid, jsonb, text, text),
  receipt_submit(uuid), receipt_return(uuid, text), receipt_verify(uuid, text) from public, anon;
grant execute on function supplier_save(uuid, text, text, text, text, boolean), proc_report_need(uuid, jsonb, text, boolean),
  proc_submit(uuid, jsonb, text), proc_decide(uuid, boolean, text), proc_order(uuid, uuid, text, jsonb, text), proc_ship(uuid, text, date),
  proc_arrive(uuid, text), proc_cancel(uuid, text), proc_close(uuid, text), receipt_start(uuid), receipt_save(uuid, jsonb, text, text),
  receipt_submit(uuid), receipt_return(uuid, text), receipt_verify(uuid, text) to authenticated;

-- Penerimaan LANGSUNG lama (tanpa pengadaan) tetap ada, tetapi sejak INV-1 hanya Admin/PIC dan Super Admin.
