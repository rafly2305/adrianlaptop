-- INV-3: Barang keluar (pengajuan + persetujuan), Stok Opname (hitung Sales -> persetujuan PIC),
--        dan pemakaian spare part servis (stok berkurang setelah dikonfirmasi PIC).
-- Jalankan SETELAH INV-2. Aman diulang. Tidak menghapus data lama.

-- =====================================================================================
-- A. BARANG KELUAR: kerusakan, kehilangan, kebutuhan internal
--    Sales mengajukan -> PIC memutuskan -> stok baru berkurang SAAT disetujui (satu kali, lewat issue_stock).
--    Penjualan tetap lewat POS; transfer tetap lewat alur transfer; servis lewat konfirmasi spare part (bagian C).
-- =====================================================================================
create table if not exists stock_out_requests (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  branch_id uuid not null references branches(id),
  reason_type text not null check (reason_type in ('rusak', 'hilang', 'internal')),
  product_id uuid not null references products(id),
  unit_id uuid references inventory_units(id),
  qty int not null check (qty > 0),
  note text not null,
  investigation_note text,                       -- wajib untuk kehilangan (hasil pemeriksaan)
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'cancelled')),
  requested_by uuid references profiles(id), requested_at timestamptz not null default now(),
  decided_by uuid references profiles(id), decided_at timestamptz, decision_note text,
  movement_id uuid references stock_movements(id),
  data_origin data_origin not null default 'real',
  check (reason_type <> 'hilang' or length(btrim(coalesce(investigation_note, ''))) >= 10)
);
create index if not exists stock_out_requests_branch_idx on stock_out_requests (branch_id, status, requested_at desc);
create unique index if not exists stock_out_requests_unit_pending_uq on stock_out_requests (unit_id) where unit_id is not null and status = 'submitted';

alter table stock_out_requests enable row level security;
drop policy if exists stock_out_sel on stock_out_requests;
create policy stock_out_sel on stock_out_requests for select to authenticated
  using (can_access_branch(branch_id) and has_role(array['super_admin', 'branch_admin', 'sales', 'finance']::app_role[]));

create or replace function stockout_request(p_branch uuid, p_reason text, p_product uuid, p_unit uuid, p_qty int, p_note text, p_investigation text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_b branches%rowtype; v_p products%rowtype; v_u inventory_units%rowtype; v_id uuid; v_no text; v_day text; v_bal int; v_pend int; v_qty int;
begin
  perform assert_access(p_branch, array['super_admin', 'branch_admin', 'sales']::app_role[]);
  if p_reason is null or p_reason not in ('rusak', 'hilang', 'internal') then raise exception 'invalid_reason'; end if;
  if p_note is null or length(btrim(p_note)) < 3 then raise exception 'reason_required'; end if;
  if p_reason = 'hilang' and (p_investigation is null or length(btrim(p_investigation)) < 10) then raise exception 'investigation_required'; end if;
  select * into v_b from branches where id = p_branch and active;
  if not found then raise exception 'branch_not_found'; end if;
  select * into v_p from products where id = p_product and not archived;
  if not found then raise exception 'product_not_found'; end if;
  if v_p.tracking = 'serialized' then
    select * into v_u from inventory_units where id = p_unit and product_id = p_product;
    if not found or v_u.branch_id <> p_branch or v_u.status <> 'available' or v_u.archived then raise exception 'unit_unavailable'; end if;
    v_qty := 1;
  else
    v_qty := coalesce(p_qty, 0);
    if v_qty <= 0 then raise exception 'invalid_qty'; end if;
    select coalesce(qty, 0) into v_bal from inventory_balances where product_id = p_product and branch_id = p_branch;
    select coalesce(sum(qty), 0) into v_pend from stock_out_requests where product_id = p_product and branch_id = p_branch and status = 'submitted';
    if coalesce(v_bal, 0) - v_pend < v_qty then raise exception 'insufficient_stock'; end if;
  end if;
  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_no := 'SKL-' || v_day || '-' || lpad(next_number('SKL-' || v_day)::text, 4, '0');
  begin
    insert into stock_out_requests(number, branch_id, reason_type, product_id, unit_id, qty, note, investigation_note, requested_by, data_origin)
    values (v_no, p_branch, p_reason, p_product, case when v_p.tracking = 'serialized' then p_unit end, v_qty, btrim(p_note),
            nullif(btrim(coalesce(p_investigation, '')), ''), auth.uid(), v_b.data_origin) returning id into v_id;
  exception when unique_violation then raise exception 'request_pending';
  end;
  perform log_audit(p_branch, 'stockout.request', 'stock_out_requests', v_id, jsonb_build_object('number', v_no, 'reason', p_reason, 'qty', v_qty));
  return v_id;
end $$;

create or replace function stockout_decide(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_r stock_out_requests%rowtype; v_mv uuid;
begin
  select * into v_r from stock_out_requests where id = p_id for update;
  if not found then raise exception 'request_not_found'; end if;
  perform assert_access(v_r.branch_id, array['super_admin', 'branch_admin']::app_role[]);
  if v_r.status <> 'submitted' then raise exception 'invalid_status'; end if;
  if v_r.requested_by = auth.uid() and auth_role()::text <> 'super_admin' then raise exception 'self_approval_forbidden' using errcode = '42501'; end if;
  if not coalesce(p_approve, false) and (p_note is null or length(btrim(p_note)) < 3) then raise exception 'reason_required'; end if;
  if coalesce(p_approve, false) then
    v_mv := issue_stock(v_r.branch_id, v_r.product_id, v_r.unit_id, v_r.qty, v_r.reason_type, null,
                        v_r.number || ': ' || v_r.note || coalesce(' | Pemeriksaan: ' || v_r.investigation_note, ''));
  end if;
  update stock_out_requests set status = case when coalesce(p_approve, false) then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), ''), movement_id = v_mv where id = p_id;
  perform log_audit(v_r.branch_id, case when coalesce(p_approve, false) then 'stockout.approve' else 'stockout.reject' end, 'stock_out_requests', p_id,
                    jsonb_build_object('number', v_r.number, 'reason', v_r.reason_type, 'qty', v_r.qty, 'self', v_r.requested_by = auth.uid()));
end $$;

create or replace function stockout_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_r stock_out_requests%rowtype;
begin
  select * into v_r from stock_out_requests where id = p_id for update;
  if not found then raise exception 'request_not_found'; end if;
  perform assert_access(v_r.branch_id, array['super_admin', 'branch_admin', 'sales']::app_role[]);
  if v_r.status <> 'submitted' then raise exception 'invalid_status'; end if;
  if v_r.requested_by is distinct from auth.uid() and auth_role()::text not in ('super_admin', 'branch_admin') then raise exception 'forbidden_role' using errcode = '42501'; end if;
  update stock_out_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = p_id;
  perform log_audit(v_r.branch_id, 'stockout.cancel', 'stock_out_requests', p_id, jsonb_build_object('number', v_r.number));
end $$;

-- =====================================================================================
-- B. STOK OPNAME: draft (Sales menghitung) -> submitted (menunggu PIC) -> confirmed (stok disesuaikan)
-- =====================================================================================
alter table stock_opnames add column if not exists submitted_by uuid references profiles(id);
alter table stock_opnames add column if not exists submitted_at timestamptz;
alter table stock_opnames add column if not exists review_note text;
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.stock_opnames'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%status%'
  loop execute format('alter table public.stock_opnames drop constraint %I', c.conname); end loop;
  alter table public.stock_opnames add constraint stock_opnames_status_check
    check (status in ('draft', 'submitted', 'confirmed', 'cancelled'));
end $$;

-- Simpan hitungan: hanya saat draft; Sales hanya pada opname yang ia buat; PIC/Super Admin boleh semua.
create or replace function opname_save(p_id uuid, p_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_o stock_opnames%rowtype; v_it jsonb; v_row stock_opname_items%rowtype; v_phys int;
begin
  select * into v_o from stock_opnames where id = p_id for update;
  if not found then raise exception 'opname_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin', 'branch_admin', 'sales']::app_role[]);
  if v_o.status <> 'draft' then raise exception 'opname_not_draft'; end if;
  if v_o.created_by is distinct from auth.uid() and auth_role()::text not in ('super_admin', 'branch_admin') then raise exception 'forbidden_role' using errcode = '42501'; end if;
  for v_it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    select * into v_row from stock_opname_items where id = (v_it ->> 'id')::uuid and opname_id = p_id;
    if not found then continue; end if;
    v_phys := (v_it ->> 'physical')::int;
    if v_phys is null or v_phys < 0 or (v_row.unit_id is not null and v_phys > 1) then raise exception 'invalid_qty'; end if;
    update stock_opname_items set physical_qty = v_phys, reason = nullif(btrim(coalesce(v_it ->> 'reason', '')), '') where id = v_row.id;
  end loop;
end $$;

create or replace function opname_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o stock_opnames%rowtype;
begin
  select * into v_o from stock_opnames where id = p_id for update;
  if not found then raise exception 'opname_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin', 'branch_admin', 'sales']::app_role[]);
  if v_o.status <> 'draft' then raise exception 'opname_not_draft'; end if;
  if v_o.created_by is distinct from auth.uid() and auth_role()::text not in ('super_admin', 'branch_admin') then raise exception 'forbidden_role' using errcode = '42501'; end if;
  update stock_opnames set status = 'cancelled' where id = p_id;
  perform log_audit(v_o.branch_id, 'opname.cancel', 'stock_opnames', p_id, jsonb_build_object('number', v_o.number));
end $$;

-- Sales mengirim hitungan fisik. Semua selisih wajib berketerangan. Stok BELUM berubah.
create or replace function opname_submit(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o stock_opnames%rowtype; v_diff int; v_missing int;
begin
  select * into v_o from stock_opnames where id = p_id for update;
  if not found then raise exception 'opname_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin', 'branch_admin', 'sales']::app_role[]);
  if v_o.status <> 'draft' then raise exception 'opname_not_draft'; end if;
  if v_o.created_by is distinct from auth.uid() and auth_role()::text not in ('super_admin', 'branch_admin') then raise exception 'forbidden_role' using errcode = '42501'; end if;
  select count(*), count(*) filter (where reason is null or length(btrim(reason)) < 3)
    into v_diff, v_missing from stock_opname_items where opname_id = p_id and physical_qty is not null and physical_qty <> system_qty;
  if v_missing > 0 then raise exception 'reason_required'; end if;
  update stock_opnames set status = 'submitted', submitted_by = auth.uid(), submitted_at = now(), review_note = null where id = p_id;
  perform log_audit(v_o.branch_id, 'opname.submit', 'stock_opnames', p_id, jsonb_build_object('number', v_o.number, 'differences', v_diff));
end $$;

-- PIC mengembalikan hitungan ke Sales.
create or replace function opname_return(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_o stock_opnames%rowtype;
begin
  select * into v_o from stock_opnames where id = p_id for update;
  if not found then raise exception 'opname_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin', 'branch_admin']::app_role[]);
  if v_o.status <> 'submitted' then raise exception 'invalid_status'; end if;
  if p_note is null or length(btrim(p_note)) < 3 then raise exception 'reason_required'; end if;
  update stock_opnames set status = 'draft', review_note = btrim(p_note) where id = p_id;
  perform log_audit(v_o.branch_id, 'opname.return', 'stock_opnames', p_id, jsonb_build_object('number', v_o.number, 'note', btrim(p_note)));
end $$;

-- PIC memverifikasi dan menyetujui: penyesuaian stok baru dibuat di sini, seluruhnya tercatat di riwayat stok & audit.
create or replace function opname_confirm(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_o stock_opnames%rowtype; v_i stock_opname_items%rowtype; v_u inventory_units%rowtype;
        v_delta int; v_cur int; v_n int := 0; v_detail jsonb := '[]'::jsonb;
begin
  select * into v_o from stock_opnames where id = p_id for update;
  if not found then raise exception 'opname_not_found'; end if;
  perform assert_access(v_o.branch_id, array['super_admin', 'branch_admin']::app_role[]);
  if v_o.status <> 'submitted' then raise exception 'opname_not_submitted'; end if;
  if (v_o.created_by = auth.uid() or v_o.submitted_by = auth.uid()) and auth_role()::text <> 'super_admin' then raise exception 'self_approval_forbidden' using errcode = '42501'; end if;
  for v_i in select * from stock_opname_items
              where opname_id = p_id and physical_qty is not null and physical_qty <> system_qty order by id loop
    if v_i.reason is null or length(btrim(v_i.reason)) < 3 then raise exception 'reason_required'; end if;
    v_delta := v_i.physical_qty - v_i.system_qty;
    if v_i.unit_id is not null then
      select * into v_u from inventory_units where id = v_i.unit_id for update;
      if not found or v_u.branch_id <> v_o.branch_id or v_u.status <> 'available' or v_u.archived then raise exception 'unit_unavailable'; end if;
      update inventory_units set status = 'archived', archived = true where id = v_u.id;
      insert into stock_movements(branch_id, product_id, unit_id, type, qty, ref_type, ref_id, reason, actor_id, data_origin, ref_no, note)
      values (v_o.branch_id, v_i.product_id, v_u.id, 'adjust', -1, 'opname', p_id, 'Stok opname: unit tidak ditemukan',
              auth.uid(), v_o.data_origin, v_o.number, btrim(v_i.reason));
      v_detail := v_detail || jsonb_build_object('unit', v_u.internal_asset_code, 'delta', -1, 'reason', btrim(v_i.reason));
    else
      insert into inventory_balances(product_id, branch_id, qty) values (v_i.product_id, v_o.branch_id, 0) on conflict do nothing;
      select qty into v_cur from inventory_balances where product_id = v_i.product_id and branch_id = v_o.branch_id for update;
      if v_cur + v_delta < 0 then raise exception 'negative_stock'; end if;
      update inventory_balances set qty = v_cur + v_delta where product_id = v_i.product_id and branch_id = v_o.branch_id;
      insert into stock_movements(branch_id, product_id, type, qty, ref_type, ref_id, reason, actor_id, data_origin, ref_no, note)
      values (v_o.branch_id, v_i.product_id, 'adjust', v_delta, 'opname', p_id, 'Stok opname: penyesuaian selisih',
              auth.uid(), v_o.data_origin, v_o.number, btrim(v_i.reason));
      v_detail := v_detail || jsonb_build_object('product', v_i.product_id, 'delta', v_delta, 'from', v_cur, 'reason', btrim(v_i.reason));
    end if;
    v_n := v_n + 1;
  end loop;
  update stock_opnames set status = 'confirmed', confirmed_by = auth.uid(), confirmed_at = now() where id = p_id;
  perform log_audit(v_o.branch_id, 'opname.confirm', 'stock_opnames', p_id,
                    jsonb_build_object('number', v_o.number, 'adjusted', v_n, 'lines', v_detail, 'self', v_o.created_by = auth.uid()));
end $$;

-- =====================================================================================
-- C. SPARE PART SERVIS: tercatat teknisi (pending) -> dikonfirmasi PIC -> stok berkurang SEKALI
--    Baris lama / spare part tanpa produk stok berstatus 'none' dan TIDAK menyentuh stok.
-- =====================================================================================
alter table service_repair_parts add column if not exists stock_status text not null default 'none';
alter table service_repair_parts add column if not exists stock_confirmed_by uuid references profiles(id);
alter table service_repair_parts add column if not exists stock_confirmed_at timestamptz;
alter table service_repair_parts add column if not exists stock_note text;
alter table service_repair_parts add column if not exists stock_movement_id uuid references stock_movements(id);
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.service_repair_parts'::regclass and conname = 'service_repair_parts_stock_status_check') then
    alter table public.service_repair_parts add constraint service_repair_parts_stock_status_check
      check (stock_status in ('none', 'pending', 'confirmed', 'cancelled'));
  end if;
end $$;

create or replace function service_part_pending() returns trigger
language plpgsql as $$
begin
  if new.product_id is not null and new.stock_status = 'none' then new.stock_status := 'pending'; end if;
  return new;
end $$;
drop trigger if exists trg_service_part_pending on service_repair_parts;
create trigger trg_service_part_pending before insert on service_repair_parts for each row execute function service_part_pending();

create or replace function part_use_decide(p_part uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare v_pt service_repair_parts%rowtype; v_t service_tickets%rowtype; v_p products%rowtype; v_b branches%rowtype; v_bal int; v_mv uuid; v_qty int;
begin
  select * into v_pt from service_repair_parts where id = p_part for update;
  if not found then raise exception 'part_not_found'; end if;
  select * into v_t from service_tickets where id = v_pt.ticket_id;
  perform assert_access(v_t.branch_id, array['super_admin', 'branch_admin']::app_role[]);
  if v_pt.stock_status <> 'pending' then raise exception 'invalid_status'; end if;
  if not coalesce(p_approve, false) then
    if p_note is null or length(btrim(p_note)) < 3 then raise exception 'reason_required'; end if;
    update service_repair_parts set stock_status = 'cancelled', stock_confirmed_by = auth.uid(), stock_confirmed_at = now(), stock_note = btrim(p_note) where id = p_part;
    perform log_audit(v_t.branch_id, 'part.reject', 'service_repair_parts', p_part, jsonb_build_object('ticket', v_t.ticket_no, 'note', btrim(p_note)));
    return;
  end if;
  select * into v_p from products where id = v_pt.product_id;
  if not found then raise exception 'product_not_found'; end if;
  if v_p.tracking <> 'quantity' then raise exception 'part_requires_quantity_product'; end if;
  if v_pt.qty <> trunc(v_pt.qty) then raise exception 'invalid_qty'; end if;
  v_qty := v_pt.qty::int;
  select * into v_b from branches where id = v_t.branch_id;
  select qty into v_bal from inventory_balances where product_id = v_p.id and branch_id = v_t.branch_id for update;
  if v_bal is null or v_bal < v_qty then raise exception 'insufficient_stock'; end if;
  update inventory_balances set qty = qty - v_qty where product_id = v_p.id and branch_id = v_t.branch_id;
  insert into stock_movements(branch_id, product_id, type, qty, ref_type, ref_id, reason, actor_id, data_origin, ref_no, note)
  values (v_t.branch_id, v_p.id, 'issue', -v_qty, 'service_part', p_part, 'Pemakaian spare part servis', auth.uid(), v_b.data_origin,
          v_t.ticket_no, v_pt.part_name) returning id into v_mv;
  update service_repair_parts set stock_status = 'confirmed', stock_confirmed_by = auth.uid(), stock_confirmed_at = now(),
         stock_note = nullif(btrim(coalesce(p_note, '')), ''), stock_movement_id = v_mv where id = p_part;
  perform log_audit(v_t.branch_id, 'part.confirm', 'service_repair_parts', p_part, jsonb_build_object('ticket', v_t.ticket_no, 'qty', v_qty, 'product', v_p.id));
end $$;

-- ===== Hak eksekusi =====
revoke execute on function stockout_request(uuid, text, uuid, uuid, int, text, text), stockout_decide(uuid, boolean, text), stockout_cancel(uuid),
  opname_submit(uuid), opname_return(uuid, text), part_use_decide(uuid, boolean, text) from public, anon;
grant execute on function stockout_request(uuid, text, uuid, uuid, int, text, text), stockout_decide(uuid, boolean, text), stockout_cancel(uuid),
  opname_submit(uuid), opname_return(uuid, text), part_use_decide(uuid, boolean, text) to authenticated;
grant execute on function opname_save(uuid, jsonb), opname_cancel(uuid), opname_confirm(uuid) to authenticated;
