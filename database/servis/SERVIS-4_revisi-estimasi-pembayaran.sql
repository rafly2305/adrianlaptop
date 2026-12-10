-- SERVIS-4: estimasi langsung CS + validasi teknisi, pembayaran oleh CS (kembalian, konfirmasi manual non-tunai,
-- anti pembayaran ganda), nomor struk, log cetak. Hanya MENAMBAH/mengganti fungsi buatan SERVIS-3. Aman diulang.
-- Jalankan sesudah SERVIS-1..3 (satu kali Run, tanpa SERVIS-1 lagi).

-- ============ A. Kolom baru ============
alter table public.service_tickets
  add column if not exists cs_assessment text,           -- wawancara & dugaan awal CS (dibedakan dari diagnosis teknisi)
  add column if not exists service_warranty_note text;   -- informasi garansi servis (opsional) untuk nota/struk
alter table public.service_estimates
  add column if not exists origin text not null default 'teknisi' check (origin in ('cs','teknisi')),
  add column if not exists validation_status text not null default 'tidak_perlu'
    check (validation_status in ('tidak_perlu','menunggu_validasi','sesuai','tidak_sesuai','direvisi')),
  add column if not exists validated_by uuid references public.profiles(id),
  add column if not exists validated_at timestamptz,
  add column if not exists validation_note text,
  add column if not exists change_reason text;
alter table public.service_invoices
  add column if not exists discount numeric(14,2) not null default 0 check (discount >= 0);
alter table public.service_payments
  add column if not exists tendered numeric(14,2),
  add column if not exists change_amount numeric(14,2) not null default 0,
  add column if not exists receipt_no text,
  add column if not exists request_id uuid,
  add column if not exists confirmed_by uuid references public.profiles(id),
  add column if not exists confirmed_at timestamptz;
update public.service_payments set receipt_no = 'PAY-S-' || to_char(paid_at at time zone 'Asia/Jakarta', 'YYMMDD') || '-' || upper(substr(replace(id::text,'-',''), 1, 6))
 where receipt_no is null;
update public.service_payments set tendered = amount, confirmed_at = coalesce(confirmed_at, paid_at), confirmed_by = coalesce(confirmed_by, received_by) where tendered is null;
create unique index if not exists service_payments_request_uq on public.service_payments(request_id) where request_id is not null;
create unique index if not exists service_payments_receipt_no_uq on public.service_payments(receipt_no) where receipt_no is not null;

create table if not exists public.service_print_logs (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.service_tickets(id),
  doc_type text not null check (doc_type in ('nota_servis','struk_pembayaran')),
  payment_id uuid references public.service_payments(id),
  paper_width int not null check (paper_width in (58,80)),
  printed_by uuid references public.profiles(id),
  printed_at timestamptz not null default now()
);
create index if not exists service_print_logs_ticket on public.service_print_logs(ticket_id);
alter table public.service_print_logs enable row level security;
drop policy if exists service_print_logs_sel on public.service_print_logs;
create policy service_print_logs_sel on public.service_print_logs for select to authenticated
  using (exists (select 1 from public.service_tickets x where x.id = ticket_id)
         and has_role(array['super_admin','branch_admin','service_staff','sales','finance']::public.app_role[]));
revoke all on public.service_print_logs from anon;
revoke insert, update, delete, truncate on public.service_print_logs from authenticated;
grant select on public.service_print_logs to authenticated;

-- ============ B. Transisi tambahan ============
insert into public.service_status_transitions(from_status, to_status) values
  ('menunggu_teknisi','estimasi_ditolak'), ('pemeriksaan_awal','estimasi_ditolak'), ('pemeriksaan_awal','sedang_diperbaiki')
on conflict do nothing;

-- ============ C. Dasar pekerjaan: estimasi disetujui DAN (bila dibuat CS) sudah divalidasi teknisi ============
create or replace function public._svc_has_new_work_basis(p_ticket uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.service_tickets t where t.id = p_ticket and t.warranty_decision = 'ditanggung')
      or exists (select 1 from public.service_estimates e where e.ticket_id = p_ticket and e.status = 'disetujui' and e.validation_status in ('tidak_perlu','sesuai'))
$$;

-- ============ D. Keputusan pelanggan (mendukung estimasi CS yang menunggu validasi) ============
create or replace function public._svc_decide(p_estimate uuid, p_approve boolean, p_note text, p_via text, p_customer uuid, p_customer_user uuid, p_recorder uuid)
returns void language plpgsql security definer set search_path = public as $$
declare e public.service_estimates%rowtype; t public.service_tickets%rowtype;
begin
  select * into e from public.service_estimates where id = p_estimate for update;
  if not found then raise exception 'estimate_not_found'; end if;
  select * into t from public.service_tickets where id = e.ticket_id for update;
  if e.status <> 'terkirim' then raise exception 'estimate_not_decidable'; end if;
  if e.validation_status = 'tidak_sesuai' then raise exception 'estimate_invalid_validation'; end if;
  if not (t.status = 'menunggu_persetujuan_customer' or (e.origin = 'cs' and t.status in ('menunggu_teknisi','pemeriksaan_awal'))) then
    raise exception 'wrong_status';
  end if;
  insert into public.service_estimate_decisions(estimate_id, decision, amount, version, decided_via, customer_id, decided_by_user, recorded_by, note)
  values (p_estimate, case when p_approve then 'setuju' else 'tolak' end, case when p_approve then e.total else 0 end, e.version,
          p_via, p_customer, p_customer_user, p_recorder, nullif(btrim(coalesce(p_note,'')), ''));
  update public.service_estimates set status = case when p_approve then 'disetujui' else 'ditolak' end, decided_at = now() where id = p_estimate;
  update public.service_tickets set
    paid_estimate = (select coalesce(sum(total),0) from public.service_estimates where ticket_id = e.ticket_id and status = 'disetujui'),
    customer_approval = case when p_approve then 'setuju' when e.kind = 'awal' then 'menolak' else customer_approval end,
    resolution = case when not p_approve and e.kind = 'awal'
      then 'Customer menolak estimasi' || coalesce(': ' || nullif(btrim(coalesce(p_note,'')), ''), '') || '. Perbaikan tidak dilanjutkan dan tidak ada biaya diagnosis. Unit dikembalikan.' else resolution end
  where id = e.ticket_id;
  if p_approve then
    if e.validation_status = 'menunggu_validasi' then
      perform public._svc_note(e.ticket_id, 'status', 'Estimasi versi ' || e.version || ' disetujui. Menunggu validasi teknisi sebelum perbaikan dimulai.');
    else
      perform public._svc_status(e.ticket_id, 'sedang_diperbaiki', 'Estimasi versi ' || e.version || ' disetujui. Teknisi dapat memulai pekerjaan.');
    end if;
  elsif e.kind = 'awal' then
    perform public._svc_status(e.ticket_id, 'estimasi_ditolak', 'Estimasi ditolak. Perbaikan tidak dilanjutkan; laptop akan dikembalikan tanpa biaya diagnosis.');
  else
    perform public._svc_status(e.ticket_id, 'sedang_diperbaiki', 'Pekerjaan tambahan ditolak. Perbaikan berlanjut sesuai estimasi yang sudah disetujui.');
  end if;
  perform public._svc_note(e.ticket_id, 'persetujuan', 'Keputusan estimasi versi ' || e.version || ': ' || case when p_approve then 'DISETUJUI' else 'DITOLAK' end ||
    ' (' || case p_via when 'portal' then 'melalui portal customer' else 'dicatat Customer Service' end || '), nominal Rp' || to_char(e.total, 'FM999G999G999G990') || '.');
  if p_via = 'dicatat_cs' then
    perform public.log_audit(t.branch_id, 'service.estimate.decide', 'service_estimates', p_estimate, jsonb_build_object('approve', p_approve, 'via', p_via));
  end if;
end $$;

-- ============ E. Estimasi langsung oleh CS (hari penerimaan) ============
create or replace function public.svc_cs_create_estimate(p_ticket uuid, p_items jsonb, p_est_days int, p_customer_note text, p_reason text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_ver int; v_id uuid; v_total numeric; e jsonb; v_prev boolean;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if t.ticket_type <> 'servis_berbayar' then raise exception 'wrong_type'; end if;
  if t.status not in ('menunggu_teknisi','pemeriksaan_awal') then raise exception 'wrong_status'; end if;
  if not exists (select 1 from public.service_unit_receipts where ticket_id = p_ticket) then raise exception 'unit_not_received'; end if;
  if exists (select 1 from public.service_estimates where ticket_id = p_ticket and kind = 'awal' and status in ('disetujui','ditolak')) then raise exception 'estimate_already_decided'; end if;
  perform public._svc_validate_items(p_items);
  select exists (select 1 from public.service_estimates where ticket_id = p_ticket and kind = 'awal' and status in ('siap_dikirim','terkirim')) into v_prev;
  if v_prev and length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'reason_required'; end if;
  update public.service_estimates set status = 'digantikan', validation_status = case when validation_status in ('menunggu_validasi','tidak_sesuai') then 'direvisi' else validation_status end
   where ticket_id = p_ticket and kind = 'awal' and status in ('siap_dikirim','terkirim');
  select coalesce(max(version),0) + 1 into v_ver from public.service_estimates where ticket_id = p_ticket;
  select coalesce(sum(round((x ->> 'qty')::numeric * (x ->> 'unit_price')::numeric, 2)), 0) into v_total from jsonb_array_elements(p_items) x;
  insert into public.service_estimates(ticket_id, version, kind, status, origin, validation_status, est_days, total, customer_note, change_reason, created_by, sent_by, sent_at)
  values (p_ticket, v_ver, 'awal', 'terkirim', 'cs', 'menunggu_validasi', p_est_days, v_total, nullif(btrim(coalesce(p_customer_note,'')), ''),
          nullif(btrim(coalesce(p_reason,'')), ''), auth.uid(), auth.uid(), now()) returning id into v_id;
  for e in select * from jsonb_array_elements(p_items) loop
    insert into public.service_estimate_items(estimate_id, kind, description, product_id, qty, unit_price)
    values (v_id, e ->> 'kind', btrim(e ->> 'description'), nullif(e ->> 'product_id','')::uuid, (e ->> 'qty')::numeric, (e ->> 'unit_price')::numeric);
  end loop;
  perform public._svc_note(p_ticket, 'estimasi', 'Estimasi awal CS versi ' || v_ver || ' dibuat pada hari penerimaan (menunggu validasi teknisi).' || coalesce(' Alasan perubahan: ' || nullif(btrim(coalesce(p_reason,'')), ''), ''));
  perform public._svc_note(p_ticket, 'komunikasi', 'Estimasi awal biaya versi ' || v_ver || ' telah disampaikan Customer Service. Teknisi akan memvalidasi sebelum perbaikan dimulai.');
  perform public.log_audit(t.branch_id, 'service.estimate.cs_create', 'service_estimates', v_id, jsonb_build_object('version', v_ver, 'total', v_total));
  return v_id;
end $$;

-- ============ F. Validasi estimasi CS oleh teknisi ============
create or replace function public.svc_validate_estimate(p_estimate uuid, p_result text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare e public.service_estimates%rowtype; t public.service_tickets%rowtype;
begin
  select * into e from public.service_estimates where id = p_estimate for update;
  if not found then raise exception 'estimate_not_found'; end if;
  t := public._svc_lock(e.ticket_id, array['super_admin','branch_admin','technician']::public.app_role[]);
  if p_result not in ('sesuai','tidak_sesuai') then raise exception 'invalid_decision'; end if;
  if e.origin <> 'cs' or e.validation_status <> 'menunggu_validasi' then raise exception 'estimate_not_ready'; end if;
  if t.status <> 'pemeriksaan_awal' then raise exception 'wrong_status'; end if;
  if not exists (select 1 from public.service_diagnoses where ticket_id = e.ticket_id) then raise exception 'diagnosis_required'; end if;
  if length(btrim(coalesce(p_note,''))) < (case when p_result = 'sesuai' then 3 else 5 end) then raise exception 'invalid_note'; end if;
  if p_result = 'tidak_sesuai' and e.status <> 'terkirim' then raise exception 'estimate_already_decided'; end if;
  update public.service_estimates set validation_status = p_result, validated_by = auth.uid(), validated_at = now(), validation_note = btrim(p_note) where id = p_estimate;
  perform public._svc_note(e.ticket_id, 'estimasi', 'Teknisi memvalidasi estimasi CS versi ' || e.version || ': ' ||
    case p_result when 'sesuai' then 'SESUAI dengan kerusakan' else 'TIDAK SESUAI, perlu estimasi revisi' end || '. ' || btrim(p_note));
  if p_result = 'sesuai' and e.status = 'disetujui' then
    perform public._svc_status(e.ticket_id, 'sedang_diperbaiki', 'Estimasi tervalidasi teknisi dan sudah disetujui. Perbaikan dimulai.');
  elsif p_result = 'tidak_sesuai' then
    perform public._svc_note(e.ticket_id, 'komunikasi', 'Hasil pemeriksaan teknisi berbeda dari estimasi awal. Estimasi revisi akan disampaikan untuk persetujuan Anda.');
  end if;
end $$;

-- ============ G. Estimasi teknisi: alasan perubahan + menandai estimasi CS yang diganti ============
drop function if exists public.svc_create_estimate(uuid, jsonb, int, text, text, boolean);
create or replace function public.svc_create_estimate(p_ticket uuid, p_items jsonb, p_est_days int, p_note text, p_customer_note text, p_additional boolean default false, p_reason text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_kind text; v_ver int; v_id uuid; v_total numeric; e jsonb; v_diag uuid; v_prev boolean; v_super boolean;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','technician']::public.app_role[]);
  perform public._svc_validate_items(p_items);
  select id into v_diag from public.service_diagnoses where ticket_id = p_ticket order by seq desc limit 1;
  if v_diag is null then raise exception 'diagnosis_required'; end if;
  if t.ticket_type = 'klaim_garansi' and coalesce(t.warranty_decision,'') <> 'ditanggung' then raise exception 'warranty_undecided'; end if;
  if t.ticket_type not in ('servis_berbayar','klaim_garansi') then raise exception 'wrong_type'; end if;
  v_kind := case when p_additional then 'tambahan' else 'awal' end;
  if p_additional then
    if t.status not in ('sedang_diperbaiki','menunggu_spare_part','menunggu_persetujuan_customer') then raise exception 'wrong_status'; end if;
  else
    if t.status not in ('pemeriksaan_awal','menunggu_persetujuan_customer') then raise exception 'wrong_status'; end if;
    if exists (select 1 from public.service_estimates where ticket_id = p_ticket and kind = 'awal' and status in ('disetujui','ditolak')) and t.ticket_type = 'servis_berbayar' then
      raise exception 'estimate_already_decided';
    end if;
  end if;
  select exists (select 1 from public.service_estimates where ticket_id = p_ticket and kind = v_kind and status = 'terkirim') into v_prev;
  select exists (select 1 from public.service_estimates where ticket_id = p_ticket and kind = v_kind and status in ('siap_dikirim','terkirim')) into v_super;
  if (v_super or p_additional) and length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'reason_required'; end if;
  update public.service_estimates set status = 'digantikan', validation_status = case when validation_status in ('menunggu_validasi','tidak_sesuai') then 'direvisi' else validation_status end
   where ticket_id = p_ticket and kind = v_kind and status in ('siap_dikirim','terkirim');
  select coalesce(max(version),0) + 1 into v_ver from public.service_estimates where ticket_id = p_ticket;
  select coalesce(sum(round((x ->> 'qty')::numeric * (x ->> 'unit_price')::numeric, 2)), 0) into v_total from jsonb_array_elements(p_items) x;
  insert into public.service_estimates(ticket_id, version, kind, status, origin, diagnosis_id, est_days, total, tech_note, customer_note, change_reason, created_by)
  values (p_ticket, v_ver, v_kind, 'siap_dikirim', 'teknisi', v_diag, p_est_days, v_total, nullif(btrim(coalesce(p_note,'')), ''), nullif(btrim(coalesce(p_customer_note,'')), ''),
          nullif(btrim(coalesce(p_reason,'')), ''), auth.uid()) returning id into v_id;
  for e in select * from jsonb_array_elements(p_items) loop
    insert into public.service_estimate_items(estimate_id, kind, description, product_id, qty, unit_price)
    values (v_id, e ->> 'kind', btrim(e ->> 'description'), nullif(e ->> 'product_id','')::uuid, (e ->> 'qty')::numeric, (e ->> 'unit_price')::numeric);
  end loop;
  perform public._svc_note(p_ticket, 'estimasi', 'Estimasi versi ' || v_ver || ' (' || v_kind || ') dibuat teknisi. Menunggu pemeriksaan dan pengiriman oleh Customer Service.' || coalesce(' Alasan: ' || nullif(btrim(coalesce(p_reason,'')), ''), ''));
  if v_prev and t.status = 'menunggu_persetujuan_customer' then
    perform public._svc_status(p_ticket, case when p_additional then 'sedang_diperbaiki' else 'pemeriksaan_awal' end::public.ticket_status,
      'Estimasi sebelumnya diganti revisi baru dan sedang diperiksa toko.');
  end if;
  return v_id;
end $$;

-- ============ H. Catatan CS & garansi servis ============
create or replace function public.svc_set_cs_assessment(p_ticket uuid, p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if t.status in ('selesai','dibatalkan') then raise exception 'wrong_status'; end if;
  if length(btrim(coalesce(p_text,''))) < 3 then raise exception 'invalid_note'; end if;
  update public.service_tickets set cs_assessment = btrim(p_text) where id = p_ticket;
  perform public._svc_note(p_ticket, 'diagnosis', 'Wawancara dan dugaan awal Customer Service dicatat (bukan diagnosis teknisi).');
end $$;

create or replace function public.svc_set_service_warranty(p_ticket uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if length(coalesce(p_note,'')) > 300 then raise exception 'invalid_note'; end if;
  update public.service_tickets set service_warranty_note = nullif(btrim(coalesce(p_note,'')), '') where id = p_ticket;
  perform public._svc_note(p_ticket, 'catatan', 'Informasi garansi servis diperbarui.');
end $$;

-- ============ I. Tagihan & pembayaran oleh CS ============
create or replace function public.svc_create_invoice(p_ticket uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_b public.branches%rowtype; v_total numeric; v_id uuid; v_day text; v_no text;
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
  insert into public.service_invoices(invoice_no, ticket_id, branch_id, customer_id, total, created_by)
  values (v_no, p_ticket, t.branch_id, t.customer_id, v_total, auth.uid()) returning id into v_id;
  insert into public.service_invoice_items(invoice_id, estimate_id, kind, description, qty, unit_price, subtotal)
  select v_id, i.estimate_id, i.kind, i.description, i.qty, i.unit_price, i.subtotal
    from public.service_estimate_items i join public.service_estimates e on e.id = i.estimate_id
   where e.ticket_id = p_ticket and e.status = 'disetujui' order by e.version, i.kind;
  if (select coalesce(sum(subtotal),0) from public.service_invoice_items where invoice_id = v_id) <> v_total then raise exception 'invoice_mismatch'; end if;
  perform public._svc_status(p_ticket, 'menunggu_pembayaran', 'Tagihan ' || v_no || ' telah diterbitkan. Pembayaran dilakukan di Customer Service saat pengambilan laptop.');
  perform public._svc_note(p_ticket, 'pembayaran', 'Invoice ' || v_no || ' dibuat.');
  perform public.log_audit(t.branch_id, 'service.invoice.create', 'service_invoices', v_id, jsonb_build_object('no', v_no, 'total', v_total));
  return v_id;
end $$;

drop function if exists public.svc_record_payment(uuid, numeric, text, text);
create or replace function public.svc_record_payment(p_invoice uuid, p_amount numeric, p_method text, p_reference text default null,
  p_tendered numeric default null, p_confirmed boolean default false, p_request uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare i public.service_invoices%rowtype; t public.service_tickets%rowtype; v_paid numeric; v_id uuid; v_methods jsonb; v_cash boolean;
  v_tend numeric; v_change numeric; v_day text; v_code text; v_no text;
begin
  select * into i from public.service_invoices where id = p_invoice for update;
  if not found then raise exception 'invoice_not_found'; end if;
  t := public._svc_lock(i.ticket_id, array['super_admin','branch_admin','service_staff','sales']::public.app_role[]);
  if p_request is not null then
    select id into v_id from public.service_payments where request_id = p_request;
    if found then return v_id; end if;            -- kirim ganda (klik dua kali / jaringan) tidak membuat pembayaran baru
  end if;
  if i.status in ('dibatalkan','dibayar') then raise exception 'invoice_not_payable'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  select value into v_methods from public.app_settings where key = 'payment_methods';
  if p_method is null or not (coalesce(v_methods, '["Tunai","QRIS","Transfer Bank","Kartu Debit"]'::jsonb) ? p_method) then raise exception 'invalid_payment_method'; end if;
  v_cash := lower(p_method) in ('tunai','cash');
  select coalesce(sum(amount),0) into v_paid from public.service_payments where invoice_id = p_invoice and status = 'aktif';
  if v_paid + p_amount > i.total then raise exception 'overpayment'; end if;
  if v_cash then
    v_tend := coalesce(p_tendered, p_amount);
    if v_tend < p_amount then raise exception 'insufficient_tendered'; end if;
    v_change := v_tend - p_amount;
  else
    if not coalesce(p_confirmed, false) then raise exception 'payment_not_confirmed'; end if;   -- QRIS/transfer/debit dikonfirmasi manual oleh CS
    if length(btrim(coalesce(p_reference,''))) < 3 then raise exception 'reference_required'; end if;
    v_tend := p_amount; v_change := 0;
  end if;
  select code into v_code from public.branches where id = i.branch_id;
  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_no := 'PAY-S-' || v_day || '-' || v_code || '-' || lpad(public.next_number('PAY-S-' || v_code || '-' || v_day)::text, 4, '0');
  insert into public.service_payments(invoice_id, amount, method, reference, received_by, tendered, change_amount, receipt_no, request_id, confirmed_by, confirmed_at)
  values (p_invoice, p_amount, p_method, nullif(btrim(coalesce(p_reference,'')), ''), auth.uid(), v_tend, v_change, v_no, p_request, auth.uid(), now()) returning id into v_id;
  update public.service_invoices set status = case when v_paid + p_amount = total then 'dibayar' else 'sebagian' end where id = p_invoice;
  perform public._svc_note(i.ticket_id, 'pembayaran', 'Pembayaran ' || v_no || ' Rp' || to_char(p_amount, 'FM999G999G999G990') || ' (' || p_method || ') dicatat' ||
    case when v_change > 0 then ', kembalian Rp' || to_char(v_change, 'FM999G999G999G990') else '' end || '.');
  if v_paid + p_amount = i.total then
    perform public._svc_status(i.ticket_id, 'menunggu_pengambilan', 'Pembayaran lunas. Laptop dapat diambil di toko.');
  end if;
  perform public.log_audit(i.branch_id, 'service.payment', 'service_payments', v_id, jsonb_build_object('amount', p_amount, 'method', p_method, 'receipt', v_no));
  return v_id;
end $$;

-- ============ J. Log cetak (nota servis / struk) ============
create or replace function public.svc_log_print(p_ticket uuid, p_doc text, p_payment uuid default null, p_width int default 80)
returns int language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; n int;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff','sales']::public.app_role[]);
  if p_doc not in ('nota_servis','struk_pembayaran') or p_width not in (58,80) then raise exception 'invalid_kind'; end if;
  if p_doc = 'struk_pembayaran' and not exists (select 1 from public.service_payments p join public.service_invoices i on i.id = p.invoice_id where p.id = p_payment and i.ticket_id = p_ticket) then
    raise exception 'payment_not_found';
  end if;
  insert into public.service_print_logs(ticket_id, doc_type, payment_id, paper_width, printed_by) values (p_ticket, p_doc, p_payment, p_width, auth.uid());
  select count(*) into n from public.service_print_logs where ticket_id = p_ticket and doc_type = p_doc and payment_id is not distinct from p_payment;
  if n > 1 then perform public._svc_note(p_ticket, 'catatan', case p_doc when 'nota_servis' then 'Nota servis' else 'Struk pembayaran' end || ' dicetak ulang (cetakan ke-' || n || ').'); end if;
  return n;
end $$;

-- ============ K. Informasi portal: tambah status validasi ============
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
    from public.service_invoices i where i.ticket_id = p_ticket and i.status <> 'dibatalkan';
  return jsonb_build_object('receipt', r, 'estimates', v_est, 'qc', v_qc, 'invoice', v_inv,
    'warranty_decision', t.warranty_decision, 'converted_from', t.converted_from, 'ticket_type', t.ticket_type);
end $$;

-- ============ L. Hak eksekusi ============
do $$ declare f text; begin
  foreach f in array array['svc_cs_create_estimate(uuid,jsonb,int,text,text)','svc_validate_estimate(uuid,text,text)',
    'svc_create_estimate(uuid,jsonb,int,text,text,boolean,text)','svc_set_cs_assessment(uuid,text)','svc_set_service_warranty(uuid,text)',
    'svc_create_invoice(uuid)','svc_record_payment(uuid,numeric,text,text,numeric,boolean,uuid)','svc_log_print(uuid,text,uuid,int)','customer_ticket_service_info(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public._svc_decide(uuid,boolean,text,text,uuid,uuid,uuid) from public, anon, authenticated;
  revoke all on function public._svc_has_new_work_basis(uuid) from public, anon, authenticated;
end $$;
