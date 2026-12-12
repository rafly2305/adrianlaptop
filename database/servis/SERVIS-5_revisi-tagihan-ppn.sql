-- SERVIS-5: revisi Tagihan & Pembayaran — PPN (snapshot per invoice), draf invoice yang dapat diperiksa/dikoreksi sebelum diterbitkan
-- (dengan riwayat perubahan), status "Menunggu Pembayaran", cetak invoice, dan pengaman pembayaran ganda tambahan.
-- Hanya MENAMBAH kolom/tabel dan mengganti fungsi buatan SERVIS-3/4. Tidak ada data yang dihapus. Aman dijalankan ulang.
-- Jalankan SESUDAH SERVIS-1..4. JANGAN menjalankan ulang SERVIS-3 sesudah SERVIS-4/5 (akan menimpa fungsi baru).

-- ============ A. Pengaturan PPN (hanya Super Admin yang dapat mengubah lewat RLS app_settings) ============
insert into public.app_settings(key, value) values
  ('ppn_enabled', 'false'::jsonb),                 -- saklar utama PPN servis
  ('company_pkp', 'false'::jsonb),                 -- perusahaan sudah PKP? Bila false, PPN tidak pernah dipungut
  ('ppn_rate', '12'::jsonb),                       -- tarif umum PPN (%)
  ('ppn_method', '"dpp_nilai_lain"'::jsonb),       -- 'normal' (DPP = subtotal) atau 'dpp_nilai_lain' (DPP = subtotal x pembilang/penyebut)
  ('ppn_dpp_numerator', '11'::jsonb), ('ppn_dpp_denominator', '12'::jsonb),   -- 11/12 x 12% = tarif efektif 11%
  ('company_npwp', '""'::jsonb)
on conflict (key) do nothing;

-- ============ B. Kolom baru invoice (snapshot subtotal & pajak) ============
alter table public.service_invoices
  add column if not exists subtotal_jasa numeric(14,2) not null default 0,
  add column if not exists subtotal_part numeric(14,2) not null default 0,
  add column if not exists subtotal numeric(14,2) not null default 0,
  add column if not exists tax_applied boolean not null default false,
  add column if not exists tax_method text,
  add column if not exists tax_rate numeric(6,2) not null default 0,
  add column if not exists tax_dpp_numerator int,
  add column if not exists tax_dpp_denominator int,
  add column if not exists tax_base numeric(14,2) not null default 0,       -- DPP
  add column if not exists tax_amount numeric(14,2) not null default 0,
  add column if not exists issued_at timestamptz,
  add column if not exists issued_by uuid references public.profiles(id);

do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid = 'public.service_invoices'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%belum_dibayar%';
  if c is not null then execute format('alter table public.service_invoices drop constraint %I', c); end if;
  alter table public.service_invoices add constraint service_invoices_status_check
    check (status in ('belum_dibayar','menunggu_pembayaran','sebagian','dibayar','dibatalkan'));
  select conname into c from pg_constraint where conrelid = 'public.service_print_logs'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%nota_servis%';
  if c is not null then execute format('alter table public.service_print_logs drop constraint %I', c); end if;
  alter table public.service_print_logs add constraint service_print_logs_doc_type_check
    check (doc_type in ('nota_servis','struk_pembayaran','invoice_servis'));
end $$;

-- Invoice lama (sebelum SERVIS-5) sudah dianggap terbit; nominalnya tidak berubah (tanpa pajak). Dijalankan sekali saja.
do $$ begin
  if not exists (select 1 from public.app_settings where key = 'svc5_backfilled') then
    update public.service_invoices i set
      subtotal_jasa = coalesce((select sum(subtotal) from public.service_invoice_items x where x.invoice_id = i.id and x.kind = 'jasa'), 0),
      subtotal_part = coalesce((select sum(subtotal) from public.service_invoice_items x where x.invoice_id = i.id and x.kind <> 'jasa'), 0),
      subtotal = i.total, tax_applied = false, tax_base = 0, tax_amount = 0,
      issued_at = i.created_at, issued_by = i.created_by,
      status = case when i.status = 'belum_dibayar' then 'menunggu_pembayaran' else i.status end;
    insert into public.app_settings(key, value) values ('svc5_backfilled', 'true'::jsonb);
  end if;
end $$;

-- ============ C. Riwayat perubahan invoice ============
create table if not exists public.service_invoice_changes (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.service_invoices(id),
  action text not null check (action in ('dibuat','rincian_diubah','diterbitkan','dibatalkan')),
  reason text, detail jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles(id), created_at timestamptz not null default now()
);
create index if not exists service_invoice_changes_inv on public.service_invoice_changes(invoice_id, created_at);
alter table public.service_invoice_changes enable row level security;
drop policy if exists service_invoice_changes_sel on public.service_invoice_changes;
create policy service_invoice_changes_sel on public.service_invoice_changes for select to authenticated
  using (exists (select 1 from public.service_invoices i where i.id = invoice_id));
revoke all on public.service_invoice_changes from anon;
revoke insert, update, delete, truncate on public.service_invoice_changes from authenticated;
grant select on public.service_invoice_changes to authenticated;

-- ============ D. Helper pajak ============
create or replace function public._svc_tax_config() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'ppn_enabled'), false),
    'pkp',     coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'company_pkp'), false),
    'rate',    coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'ppn_rate'), 12),
    'method',  coalesce((select value #>> '{}' from public.app_settings where key = 'ppn_method'), 'dpp_nilai_lain'),
    'num',     coalesce((select (value #>> '{}')::int from public.app_settings where key = 'ppn_dpp_numerator'), 11),
    'den',     coalesce((select (value #>> '{}')::int from public.app_settings where key = 'ppn_dpp_denominator'), 12))
$$;

-- Hitung pajak dari subtotal. PPN hanya dipungut bila saklar aktif DAN perusahaan PKP. Pembulatan ke rupiah penuh.
create or replace function public._svc_calc_tax(p_subtotal numeric) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c jsonb := public._svc_tax_config(); v_dpp numeric; v_tax numeric; v_num int; v_den int;
begin
  if not ((c->>'enabled')::boolean and (c->>'pkp')::boolean) or p_subtotal <= 0 then
    return jsonb_build_object('applied', false, 'method', null, 'rate', 0, 'num', null, 'den', null, 'dpp', 0, 'tax', 0);
  end if;
  if (c->>'rate')::numeric < 0 or (c->>'rate')::numeric > 100 or c->>'method' not in ('normal','dpp_nilai_lain')
     or (c->>'num')::int <= 0 or (c->>'den')::int <= 0 or (c->>'num')::int > (c->>'den')::int then
    raise exception 'invalid_tax_config';
  end if;
  if c->>'method' = 'normal' then v_num := 1; v_den := 1; else v_num := (c->>'num')::int; v_den := (c->>'den')::int; end if;
  v_dpp := round(p_subtotal * v_num / v_den, 0);
  v_tax := round(v_dpp * (c->>'rate')::numeric / 100, 0);
  return jsonb_build_object('applied', true, 'method', c->>'method', 'rate', (c->>'rate')::numeric, 'num', v_num, 'den', v_den, 'dpp', v_dpp, 'tax', v_tax);
end $$;

create or replace function public._svc_invoice_log(p_invoice uuid, p_action text, p_reason text, p_detail jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.service_invoice_changes(invoice_id, action, reason, detail, actor_id)
  values (p_invoice, p_action, p_reason, coalesce(p_detail, '{}'::jsonb), public._svc_actor())
$$;

-- ============ E. Buat invoice = DRAF (belum terbit; dapat diperiksa dan dikoreksi) ============
create or replace function public.svc_create_invoice(p_ticket uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_b public.branches%rowtype; v_total numeric; v_id uuid; v_day text; v_no text; v_jasa numeric; v_part numeric;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff','sales']::public.app_role[]);
  if t.status <> 'siap_diambil' then raise exception 'wrong_status'; end if;
  if exists (select 1 from public.service_invoices where ticket_id = p_ticket and status <> 'dibatalkan') then raise exception 'invoice_exists'; end if;
  v_total := public._svc_approved_total(p_ticket);
  if v_total <= 0 then raise exception 'nothing_to_bill'; end if;
  if exists (select 1 from public.service_estimates where ticket_id = p_ticket and status = 'disetujui' and validation_status in ('menunggu_validasi','tidak_sesuai')) then raise exception 'validation_required'; end if;
  select * into v_b from public.branches where id = t.branch_id;
  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_no := 'INV-S-' || v_day || '-' || v_b.code || '-' || lpad(public.next_number('INV-S-' || v_b.code || '-' || v_day)::text, 4, '0');
  insert into public.service_invoices(invoice_no, ticket_id, branch_id, customer_id, total, subtotal, created_by)
  values (v_no, p_ticket, t.branch_id, t.customer_id, v_total, v_total, auth.uid()) returning id into v_id;
  insert into public.service_invoice_items(invoice_id, estimate_id, kind, description, qty, unit_price, subtotal)
  select v_id, i.estimate_id, i.kind, i.description, i.qty, i.unit_price, i.subtotal
    from public.service_estimate_items i join public.service_estimates e on e.id = i.estimate_id
   where e.ticket_id = p_ticket and e.status = 'disetujui' order by e.version, i.kind;
  select coalesce(sum(subtotal) filter (where kind = 'jasa'), 0), coalesce(sum(subtotal) filter (where kind <> 'jasa'), 0) into v_jasa, v_part
    from public.service_invoice_items where invoice_id = v_id;
  if v_jasa + v_part <> v_total then raise exception 'invoice_mismatch'; end if;
  update public.service_invoices set subtotal_jasa = v_jasa, subtotal_part = v_part where id = v_id;
  perform public._svc_invoice_log(v_id, 'dibuat', null, jsonb_build_object('no', v_no, 'subtotal', v_total));
  perform public._svc_note(p_ticket, 'pembayaran', 'Draf invoice ' || v_no || ' dibuat; periksa rincian lalu terbitkan.');
  perform public.log_audit(t.branch_id, 'service.invoice.create', 'service_invoices', v_id, jsonb_build_object('no', v_no, 'subtotal', v_total));
  return v_id;
end $$;

-- ============ F. Koreksi rincian draf ============
create or replace function public.svc_update_invoice_items(p_invoice uuid, p_items jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare i public.service_invoices%rowtype; t public.service_tickets%rowtype; e jsonb; v_before jsonb; v_jasa numeric; v_part numeric; v_kind text; v_qty numeric; v_price numeric; v_desc text;
begin
  select * into i from public.service_invoices where id = p_invoice for update;
  if not found then raise exception 'invoice_not_found'; end if;
  t := public._svc_lock(i.ticket_id, array['super_admin','branch_admin','service_staff','sales']::public.app_role[]);
  if i.status <> 'belum_dibayar' or i.issued_at is not null then raise exception 'invoice_issued'; end if;
  if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'invalid_note'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'items_required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'description', description, 'qty', qty, 'unit_price', unit_price) order by kind, description), '[]'::jsonb)
    into v_before from public.service_invoice_items where invoice_id = p_invoice;
  for e in select * from jsonb_array_elements(p_items) loop
    v_kind := e->>'kind'; v_desc := btrim(coalesce(e->>'description',''));
    begin v_qty := (e->>'qty')::numeric; v_price := (e->>'unit_price')::numeric; exception when others then raise exception 'invalid_items'; end;
    if v_kind not in ('jasa','sparepart') or length(v_desc) < 2 or length(v_desc) > 200 or v_qty is null or v_qty <= 0 or v_qty > 10000
       or v_price is null or v_price < 0 or v_price > 1000000000 then raise exception 'invalid_items'; end if;
  end loop;
  delete from public.service_invoice_items where invoice_id = p_invoice;
  insert into public.service_invoice_items(invoice_id, estimate_id, kind, description, qty, unit_price, subtotal)
  select p_invoice, null, x->>'kind', btrim(x->>'description'), (x->>'qty')::numeric, (x->>'unit_price')::numeric, round((x->>'qty')::numeric * (x->>'unit_price')::numeric, 2)
    from jsonb_array_elements(p_items) x;
  select coalesce(sum(subtotal) filter (where kind = 'jasa'), 0), coalesce(sum(subtotal) filter (where kind <> 'jasa'), 0) into v_jasa, v_part
    from public.service_invoice_items where invoice_id = p_invoice;
  if v_jasa + v_part <= 0 then raise exception 'nothing_to_bill'; end if;
  update public.service_invoices set subtotal_jasa = v_jasa, subtotal_part = v_part, subtotal = v_jasa + v_part, total = v_jasa + v_part where id = p_invoice;
  perform public._svc_invoice_log(p_invoice, 'rincian_diubah', btrim(p_reason), jsonb_build_object('before', v_before, 'after', p_items, 'subtotal', v_jasa + v_part));
  perform public.log_audit(i.branch_id, 'service.invoice.edit', 'service_invoices', p_invoice, jsonb_build_object('reason', btrim(p_reason), 'subtotal', v_jasa + v_part));
end $$;

-- ============ G. Terbitkan invoice: pajak dihitung & di-snapshot, tiket -> menunggu pembayaran ============
create or replace function public.svc_issue_invoice(p_invoice uuid)
returns void language plpgsql security definer set search_path = public as $$
declare i public.service_invoices%rowtype; t public.service_tickets%rowtype; x jsonb; v_total numeric;
begin
  select * into i from public.service_invoices where id = p_invoice for update;
  if not found then raise exception 'invoice_not_found'; end if;
  t := public._svc_lock(i.ticket_id, array['super_admin','branch_admin','service_staff','sales']::public.app_role[]);
  if i.status <> 'belum_dibayar' or i.issued_at is not null then raise exception 'invoice_issued'; end if;
  if t.status <> 'siap_diambil' then raise exception 'wrong_status'; end if;
  if i.subtotal <= 0 then raise exception 'nothing_to_bill'; end if;
  x := public._svc_calc_tax(i.subtotal);
  v_total := i.subtotal + (x->>'tax')::numeric;
  update public.service_invoices set tax_applied = (x->>'applied')::boolean, tax_method = x->>'method', tax_rate = (x->>'rate')::numeric,
    tax_dpp_numerator = (x->>'num')::int, tax_dpp_denominator = (x->>'den')::int, tax_base = (x->>'dpp')::numeric, tax_amount = (x->>'tax')::numeric,
    total = v_total, status = 'menunggu_pembayaran', issued_at = now(), issued_by = auth.uid() where id = p_invoice;
  perform public._svc_status(i.ticket_id, 'menunggu_pembayaran', 'Tagihan ' || i.invoice_no || ' telah diterbitkan. Pembayaran dilakukan di Customer Service/Kasir saat pengambilan laptop.');
  perform public._svc_invoice_log(p_invoice, 'diterbitkan', null, x || jsonb_build_object('subtotal', i.subtotal, 'total', v_total));
  perform public._svc_note(i.ticket_id, 'pembayaran', 'Invoice ' || i.invoice_no || ' diterbitkan, total Rp' || to_char(v_total, 'FM999G999G999G990') || '.');
  perform public.log_audit(i.branch_id, 'service.invoice.issue', 'service_invoices', p_invoice, jsonb_build_object('total', v_total, 'tax', x->>'tax'));
end $$;

-- ============ H. Pembayaran (hanya invoice terbit; anti ganda: request_id + penjaga ketukan ulang) ============
drop function if exists public.svc_record_payment(uuid, numeric, text, text, numeric, boolean, uuid);
create or replace function public.svc_record_payment(p_invoice uuid, p_amount numeric, p_method text, p_reference text default null,
  p_tendered numeric default null, p_confirmed boolean default false, p_request uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare i public.service_invoices%rowtype; t public.service_tickets%rowtype; v_paid numeric; v_id uuid; v_methods jsonb; v_cash boolean;
  v_tend numeric; v_change numeric; v_day text; v_code text; v_no text; v_ref text;
begin
  select * into i from public.service_invoices where id = p_invoice for update;       -- kunci baris: pembayaran serentak diserialisasi
  if not found then raise exception 'invoice_not_found'; end if;
  t := public._svc_lock(i.ticket_id, array['super_admin','branch_admin','service_staff','sales']::public.app_role[]);
  if p_request is not null then
    select id into v_id from public.service_payments where request_id = p_request;
    if found then return v_id; end if;                 -- kirim ulang dengan ID permintaan sama = hasil yang sama, bukan pembayaran baru
  end if;
  if i.status = 'belum_dibayar' then raise exception 'invoice_not_issued'; end if;
  if i.status in ('dibatalkan','dibayar') then raise exception 'invoice_not_payable'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  select value into v_methods from public.app_settings where key = 'payment_methods';
  if p_method is null or not (coalesce(v_methods, '["Tunai","QRIS","Transfer Bank","Kartu Debit"]'::jsonb) ? p_method) then raise exception 'invalid_payment_method'; end if;
  v_cash := lower(p_method) in ('tunai','cash');
  select coalesce(sum(amount),0) into v_paid from public.service_payments where invoice_id = p_invoice and status = 'aktif';
  if v_paid + p_amount > i.total then raise exception 'overpayment'; end if;
  v_ref := nullif(btrim(coalesce(p_reference,'')), '');
  if v_cash then
    v_tend := coalesce(p_tendered, p_amount);
    if v_tend < p_amount then raise exception 'insufficient_tendered'; end if;
    v_change := v_tend - p_amount;
  else
    if not coalesce(p_confirmed, false) then raise exception 'payment_not_confirmed'; end if;   -- QRIS/transfer/debit tidak pernah otomatis berhasil
    if v_ref is null or length(v_ref) < 3 then raise exception 'reference_required'; end if;
    v_tend := p_amount; v_change := 0;
  end if;
  -- ketukan ulang dengan ID permintaan baru (mis. halaman dimuat ulang): pembayaran identik oleh petugas yang sama dalam 15 detik ditolak
  if exists (select 1 from public.service_payments where invoice_id = p_invoice and status = 'aktif' and amount = p_amount and method = p_method
               and received_by is not distinct from auth.uid() and paid_at > now() - interval '15 seconds') then raise exception 'duplicate_payment'; end if;
  select code into v_code from public.branches where id = i.branch_id;
  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_no := 'PAY-S-' || v_day || '-' || v_code || '-' || lpad(public.next_number('PAY-S-' || v_code || '-' || v_day)::text, 4, '0');
  insert into public.service_payments(invoice_id, amount, method, reference, received_by, tendered, change_amount, receipt_no, request_id, confirmed_by, confirmed_at)
  values (p_invoice, p_amount, p_method, v_ref, auth.uid(), v_tend, v_change, v_no, p_request, auth.uid(), now()) returning id into v_id;
  -- status invoice baru diubah SETELAH baris pembayaran tersimpan (satu transaksi; gagal di mana pun = batal seluruhnya)
  update public.service_invoices set status = case when v_paid + p_amount = i.total then 'dibayar' else 'sebagian' end where id = p_invoice;
  perform public._svc_note(i.ticket_id, 'pembayaran', 'Pembayaran ' || v_no || ' Rp' || to_char(p_amount, 'FM999G999G999G990') || ' (' || p_method || ') dicatat' ||
    case when v_change > 0 then ', kembalian Rp' || to_char(v_change, 'FM999G999G999G990') else '' end || '.');
  if v_paid + p_amount = i.total then
    perform public._svc_status(i.ticket_id, 'menunggu_pengambilan', 'Pembayaran lunas. Laptop dapat diambil di toko.');
  end if;
  perform public.log_audit(i.branch_id, 'service.payment', 'service_payments', v_id, jsonb_build_object('amount', p_amount, 'method', p_method, 'receipt', v_no));
  return v_id;
end $$;

-- ============ H2. Reversal pembayaran (status kembali ke Menunggu Pembayaran, bukan Belum Dibayar) ============
create or replace function public.svc_reverse_payment(p_payment uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare p public.service_payments%rowtype; i public.service_invoices%rowtype; t public.service_tickets%rowtype; v_paid numeric;
begin
  select * into p from public.service_payments where id = p_payment for update;
  if not found then raise exception 'payment_not_found'; end if;
  select * into i from public.service_invoices where id = p.invoice_id for update;
  t := public._svc_lock(i.ticket_id, array['super_admin','branch_admin']::public.app_role[]);
  if p.status <> 'aktif' then raise exception 'payment_not_found'; end if;
  if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'reason_required'; end if;
  if t.status = 'selesai' then raise exception 'wrong_status'; end if;
  update public.service_payments set status = 'direversal', reversed_by = auth.uid(), reversed_at = now(), reversal_reason = btrim(p_reason) where id = p_payment;
  select coalesce(sum(amount),0) into v_paid from public.service_payments where invoice_id = i.id and status = 'aktif';
  update public.service_invoices set status = case when v_paid = 0 then case when i.issued_at is null then 'belum_dibayar' else 'menunggu_pembayaran' end when v_paid < total then 'sebagian' else 'dibayar' end where id = i.id;
  perform public._svc_note(i.ticket_id, 'pembayaran', 'Pembayaran Rp' || to_char(p.amount, 'FM999G999G999G990') || ' direversal admin. Alasan: ' || btrim(p_reason));
  if t.status = 'menunggu_pengambilan' and v_paid < i.total then
    perform public._svc_status(i.ticket_id, 'menunggu_pembayaran', 'Pembayaran dibatalkan; tagihan kembali belum lunas.');
  end if;
  perform public.log_audit(i.branch_id, 'service.payment.reverse', 'service_payments', p_payment, jsonb_build_object('reason', btrim(p_reason)));
end $$;

-- ============ H3. Info portal pelanggan: draf invoice tidak ditampilkan ============
create or replace function public.customer_ticket_service_info(p_ticket uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.service_tickets%rowtype; r jsonb; v_est jsonb; v_qc jsonb; v_inv jsonb; v_run public.service_qc_runs%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select t0.* into t from public.service_tickets t0 join public.customer_accounts ca on ca.customer_id = t0.customer_id
   where t0.id = p_ticket and ca.user_id = auth.uid();
  if not found then raise exception 'ticket_not_found'; end if;
  select jsonb_build_object('received_at', x.received_at, 'condition_notes', x.condition_notes, 'accessories', x.accessories, 'physical_check', x.physical_check)
    into r from public.service_unit_receipts x where x.ticket_id = p_ticket;
  if r is null then
    select jsonb_build_object('received_at', i.checked_at, 'condition_notes', i.condition_notes, 'accessories', i.accessories_received, 'physical_check', i.physical_check)
      into r from public.service_claim_intake i where i.ticket_id = p_ticket and i.unit_handed_over;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'version', e.version, 'kind', e.kind, 'status', e.status, 'total', e.total, 'est_days', e.est_days,
      'origin', e.origin, 'validation', e.validation_status, 'change_reason', e.change_reason,
      'customer_note', e.customer_note, 'sent_at', e.sent_at, 'decided_at', e.decided_at,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('kind', i.kind, 'description', i.description, 'qty', i.qty, 'unit_price', i.unit_price, 'subtotal', i.subtotal) order by i.kind, i.description), '[]'::jsonb)
                from public.service_estimate_items i where i.estimate_id = e.id),
      'decision', (select jsonb_build_object('decision', d.decision, 'amount', d.amount, 'at', d.created_at, 'note', d.note) from public.service_estimate_decisions d where d.estimate_id = e.id)
    ) order by e.version desc), '[]'::jsonb) into v_est
    from public.service_estimates e where e.ticket_id = p_ticket and e.status in ('terkirim','disetujui','ditolak');
  select * into v_run from public.service_qc_runs where ticket_id = p_ticket order by run_no desc limit 1;
  if found then
    select jsonb_build_object('result', v_run.result, 'at', v_run.created_at,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('label', q.label, 'result', q.result)), '[]'::jsonb) from public.service_qc_items q where q.run_id = v_run.id)) into v_qc;
  end if;
  select jsonb_build_object('invoice_no', i.invoice_no, 'total', i.total, 'status', i.status,
    'paid', (select coalesce(sum(p.amount),0) from public.service_payments p where p.invoice_id = i.id and p.status = 'aktif')) into v_inv
    from public.service_invoices i where i.ticket_id = p_ticket and i.status <> 'dibatalkan' and i.issued_at is not null;
  return jsonb_build_object('receipt', r, 'estimates', v_est, 'qc', v_qc, 'invoice', v_inv,
    'warranty_decision', t.warranty_decision, 'converted_from', t.converted_from, 'ticket_type', t.ticket_type);
end $$;
-- ============ H4. Pembatalan invoice (draf maupun terbit) tercatat di riwayat perubahan ============
create or replace function public.svc_void_invoice(p_invoice uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare i public.service_invoices%rowtype; t public.service_tickets%rowtype;
begin
  select * into i from public.service_invoices where id = p_invoice for update;
  if not found then raise exception 'invoice_not_found'; end if;
  t := public._svc_lock(i.ticket_id, array['super_admin','branch_admin']::public.app_role[]);
  if i.status = 'dibatalkan' then raise exception 'invoice_not_payable'; end if;
  if exists (select 1 from public.service_payments where invoice_id = p_invoice and status = 'aktif') then raise exception 'invoice_has_payments'; end if;
  if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'reason_required'; end if;
  if t.status = 'selesai' then raise exception 'wrong_status'; end if;
  update public.service_invoices set status = 'dibatalkan', void_reason = btrim(p_reason), voided_by = auth.uid(), voided_at = now() where id = p_invoice;
  perform public._svc_note(i.ticket_id, 'pembayaran', 'Invoice ' || i.invoice_no || ' dibatalkan admin. Alasan: ' || btrim(p_reason));
  if t.status = 'menunggu_pembayaran' then perform public._svc_status(i.ticket_id, 'siap_diambil', 'Tagihan dibatalkan; menunggu penerbitan tagihan baru.'); end if;
  perform public._svc_invoice_log(p_invoice, 'dibatalkan', btrim(p_reason), jsonb_build_object('status_sebelumnya', i.status));
  perform public.log_audit(i.branch_id, 'service.invoice.void', 'service_invoices', p_invoice, jsonb_build_object('reason', btrim(p_reason)));
end $$;

-- ============ I. Log cetak: tambah dokumen invoice ============
create or replace function public.svc_log_print(p_ticket uuid, p_doc text, p_payment uuid default null, p_width int default 80)
returns int language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; n int;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff','sales']::public.app_role[]);
  if p_doc not in ('nota_servis','struk_pembayaran','invoice_servis') or p_width not in (58,80) then raise exception 'invalid_kind'; end if;
  if p_doc = 'struk_pembayaran' and not exists (select 1 from public.service_payments p join public.service_invoices i on i.id = p.invoice_id where p.id = p_payment and i.ticket_id = p_ticket) then
    raise exception 'payment_not_found';
  end if;
  if p_doc = 'invoice_servis' and not exists (select 1 from public.service_invoices where ticket_id = p_ticket and status <> 'dibatalkan') then raise exception 'invoice_not_found'; end if;
  insert into public.service_print_logs(ticket_id, doc_type, payment_id, paper_width, printed_by) values (p_ticket, p_doc, p_payment, p_width, auth.uid());
  select count(*) into n from public.service_print_logs where ticket_id = p_ticket and doc_type = p_doc and payment_id is not distinct from p_payment;
  if n > 1 then perform public._svc_note(p_ticket, 'catatan', case p_doc when 'nota_servis' then 'Nota servis' when 'invoice_servis' then 'Invoice' else 'Struk pembayaran' end || ' dicetak ulang (cetakan ke-' || n || ').'); end if;
  return n;
end $$;

-- ============ J. Hak eksekusi ============
do $$ declare f text; begin
  foreach f in array array['svc_create_invoice(uuid)','svc_update_invoice_items(uuid,jsonb,text)','svc_issue_invoice(uuid)',
    'svc_record_payment(uuid,numeric,text,text,numeric,boolean,uuid)','svc_reverse_payment(uuid,text)','svc_void_invoice(uuid,text)','svc_log_print(uuid,text,uuid,int)','customer_ticket_service_info(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public._svc_tax_config() from public, anon, authenticated;
  revoke all on function public._svc_calc_tax(numeric) from public, anon, authenticated;
  revoke all on function public._svc_invoice_log(uuid,text,text,jsonb) from public, anon, authenticated;
end $$;
notify pgrst, 'reload schema';
