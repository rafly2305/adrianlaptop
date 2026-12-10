-- SERVIS-3: fungsi alur kerja (semua tulis data lewat fungsi ber-validasi; klien tidak bisa menulis langsung).
-- Jalankan setelah SERVIS-2. Aman diulang (CREATE OR REPLACE).

-- ============ Helper internal (tidak dapat dipanggil dari browser) ============
create or replace function public._svc_lock(p_ticket uuid, p_roles public.app_role[])
returns public.service_tickets language plpgsql security definer set search_path = public as $$
declare r public.service_tickets%rowtype;
begin
  select * into r from public.service_tickets where id = p_ticket for update;
  if not found then raise exception 'ticket_not_found'; end if;
  perform public.assert_access(r.branch_id, p_roles);
  if public.auth_role() = 'technician' and r.assigned_to is distinct from auth.uid()
     and not (r.assigned_to is null and r.status = 'menunggu_teknisi') then
    raise exception 'not_assigned' using errcode = '42501';
  end if;
  return r;
end $$;

create or replace function public._svc_actor() returns uuid
language sql stable security definer set search_path = public as $$ select id from public.profiles where id = auth.uid() $$;

create or replace function public._svc_note(p_ticket uuid, p_kind text, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (p_ticket, p_kind, (select status from public.service_tickets where id = p_ticket), p_note, public._svc_actor());
$$;

create or replace function public._svc_status(p_ticket uuid, p_to public.ticket_status, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_from public.ticket_status;
begin
  select status into v_from from public.service_tickets where id = p_ticket;
  if v_from = p_to then return; end if;
  if not exists (select 1 from public.service_status_transitions where from_status = v_from and to_status = p_to) then
    raise exception 'invalid_transition';
  end if;
  update public.service_tickets set status = p_to where id = p_ticket;
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id) values (p_ticket, 'status', p_to, p_note, public._svc_actor());
end $$;

create or replace function public._svc_photos(p_ticket uuid, p jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare e jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'array' then return '[]'::jsonb; end if;
  if jsonb_array_length(p) > 6 then raise exception 'too_many_photos'; end if;
  for e in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'string' or (e #>> '{}') not like (p_ticket::text || '/%') or (e #>> '{}') like '%..%' then
      raise exception 'invalid_photo';
    end if;
  end loop;
  return p;
end $$;

create or replace function public._svc_approved_total(p_ticket uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(total), 0) from public.service_estimates where ticket_id = p_ticket and status = 'disetujui'
$$;

create or replace function public._svc_pending_estimate(p_ticket uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.service_estimates where ticket_id = p_ticket and status in ('siap_dikirim','terkirim'))
$$;

create or replace function public._svc_has_new_work_basis(p_ticket uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.service_tickets t where t.id = p_ticket and t.warranty_decision = 'ditanggung')
      or exists (select 1 from public.service_estimates e where e.ticket_id = p_ticket and e.status = 'disetujui')
$$;

-- ============ Penerimaan ============
create or replace function public.svc_create_walkin(p_branch uuid, p_customer jsonb, p_type text, p_device jsonb, p_unit uuid,
  p_category text, p_desc text, p_receipt jsonb, p_assigned uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_b public.branches%rowtype; v_cust uuid; v_phone text; v_u public.inventory_units%rowtype; v_p public.products%rowtype;
  v_sale uuid; v_id uuid; v_day text; v_no text; v_prefix text; v_status public.ticket_status;
  v_brand text; v_model text; v_serial text; v_origin text; v_state text; v_cid uuid;
begin
  perform public.assert_access(p_branch, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  select * into v_b from public.branches where id = p_branch and active;
  if not found then raise exception 'branch_not_found'; end if;
  if p_type not in ('servis_berbayar','klaim_garansi') then raise exception 'invalid_type'; end if;
  if length(btrim(coalesce(p_category,''))) < 2 or length(btrim(coalesce(p_desc,''))) < 3 then raise exception 'invalid_ticket'; end if;
  if p_assigned is not null and not exists (select 1 from public.profiles where id = p_assigned and role = 'technician' and active) then
    raise exception 'invalid_technician_assignment';
  end if;
  -- perangkat
  if p_unit is not null then
    select * into v_u from public.inventory_units where id = p_unit;
    if not found or not public.can_access_branch(v_u.branch_id) then raise exception 'unit_not_found'; end if;
    select * into v_p from public.products where id = v_u.product_id;
    v_origin := 'adrian'; v_brand := v_p.brand; v_model := v_p.model; v_serial := v_u.serial_number;
    v_state := public.unit_warranty_state(p_unit);
  else
    if p_type = 'klaim_garansi' then raise exception 'unit_required'; end if;
    v_origin := coalesce(p_device ->> 'origin', 'toko_lain');
    if v_origin not in ('toko_lain','pribadi') then raise exception 'invalid_device'; end if;
    v_brand := nullif(btrim(coalesce(p_device ->> 'brand','')), ''); v_model := nullif(btrim(coalesce(p_device ->> 'model','')), '');
    v_serial := nullif(btrim(coalesce(p_device ->> 'serial','')), '');
    if v_brand is null or v_model is null then raise exception 'invalid_device'; end if;
    v_state := 'tidak_ada';
  end if;
  -- pelanggan
  if nullif(p_customer ->> 'id','') is not null then
    select id into v_cust from public.customers where id = (p_customer ->> 'id')::uuid and branch_id = p_branch;
    if v_cust is null then raise exception 'customer_required'; end if;
  elsif nullif(btrim(coalesce(p_customer ->> 'name','')), '') is not null then
    v_phone := nullif(btrim(coalesce(p_customer ->> 'phone','')), '');
    if v_phone is not null then select id into v_cust from public.customers where branch_id = p_branch and phone = v_phone limit 1; end if;
    if v_cust is null then
      insert into public.customers(branch_id, name, phone, address, data_origin)
      values (p_branch, btrim(p_customer ->> 'name'), v_phone, nullif(btrim(coalesce(p_customer ->> 'address','')), ''), v_b.data_origin)
      returning id into v_cust;
    end if;
  else raise exception 'customer_required'; end if;

  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  if p_type = 'klaim_garansi' then
    select s.id into v_sale from public.sales s join public.sale_items si on si.sale_id = s.id and si.active
     where si.unit_id = p_unit and s.status = 'completed' order by s.created_at desc limit 1;
    if exists (select 1 from public.service_tickets t where t.unit_id = p_unit and t.ticket_type = 'klaim_garansi'
               and t.status not in ('selesai','ditolak','dibatalkan')) then raise exception 'claim_already_open'; end if;
    v_prefix := 'CLM'; v_status := 'menunggu_verifikasi_cs';
  else
    if p_receipt is null or length(btrim(coalesce(p_receipt ->> 'condition_notes',''))) < 3 then raise exception 'receipt_required'; end if;
    v_prefix := 'SVC'; v_status := 'menunggu_teknisi';
  end if;
  v_no := v_prefix || '-' || v_day || '-' || v_b.code || '-' || lpad(public.next_number(v_prefix || '-' || v_b.code || '-' || v_day)::text, 4, '0');
  insert into public.service_tickets(ticket_no, branch_id, customer_id, unit_id, sale_id, category, description, status, assigned_to,
    received_at, warranty_state, created_by, data_origin, ticket_type, intake_channel, device_origin, device_brand, device_model, device_serial,
    warranty_decision, unit_handed_over_at)
  values (v_no, p_branch, v_cust, p_unit, v_sale, btrim(p_category), btrim(p_desc), v_status, p_assigned,
    public.today_wib(), v_state, auth.uid(), v_b.data_origin, p_type, 'walk_in', v_origin, v_brand, v_model, v_serial,
    case when p_type = 'klaim_garansi' then 'menunggu_verifikasi' end,
    case when p_type = 'servis_berbayar' then now() end)
  returning id into v_id;
  if p_type = 'klaim_garansi' then
    insert into public.service_claim_intake(ticket_id, customer_statement) values (v_id, btrim(p_desc));
    insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
    values (v_id, 'status', v_status, 'Klaim garansi dibuat langsung di toko. Lengkapi verifikasi nota, identitas, dan kecocokan unit.', auth.uid());
  else
    insert into public.service_unit_receipts(ticket_id, received_by, received_by_name, physical_check, condition_notes, accessories, photos, notes)
    values (v_id, auth.uid(), (select full_name from public.profiles where id = auth.uid()),
      coalesce(p_receipt -> 'physical_check', '{}'::jsonb), btrim(p_receipt ->> 'condition_notes'),
      case when jsonb_typeof(p_receipt -> 'accessories') = 'array' then p_receipt -> 'accessories' else '[]'::jsonb end,
      public._svc_photos(v_id, p_receipt -> 'photos'), nullif(btrim(coalesce(p_receipt ->> 'notes','')), ''));
    insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
    values (v_id, 'penerimaan', v_status, 'Unit diterima langsung di toko oleh Customer Service. Pemeriksaan awal dan diagnosis oleh teknisi tidak dipungut biaya.', auth.uid()),
           (v_id, 'status', v_status, 'Laptop diterima di toko. Menunggu pemeriksaan teknisi.', auth.uid());
  end if;
  perform public.log_audit(p_branch, 'service.walkin', 'service_tickets', v_id, jsonb_build_object('no', v_no, 'type', p_type));
  return v_id;
end $$;

create or replace function public.svc_receive_unit(p_ticket uuid, p_receipt jsonb, p_assigned uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_brand text; v_model text; v_serial text; v_origin text;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if t.ticket_type not in ('servis_berbayar','keluhan') then raise exception 'wrong_type'; end if;
  if t.status not in ('menunggu_unit_diserahkan','baru','menunggu_verifikasi_cs') then raise exception 'wrong_status'; end if;
  if exists (select 1 from public.service_unit_receipts where ticket_id = p_ticket) then raise exception 'receipt_exists'; end if;
  if length(btrim(coalesce(p_receipt ->> 'condition_notes',''))) < 3 then raise exception 'receipt_required'; end if;
  if p_assigned is not null and not exists (select 1 from public.profiles where id = p_assigned and role = 'technician' and active) then
    raise exception 'invalid_technician_assignment';
  end if;
  v_origin := coalesce(nullif(p_receipt #>> '{device,origin}',''), t.device_origin, 'toko_lain');
  if v_origin not in ('adrian','toko_lain','pribadi') then raise exception 'invalid_device'; end if;
  v_brand := coalesce(nullif(btrim(coalesce(p_receipt #>> '{device,brand}','')), ''), t.device_brand);
  v_model := coalesce(nullif(btrim(coalesce(p_receipt #>> '{device,model}','')), ''), t.device_model);
  v_serial := coalesce(nullif(btrim(coalesce(p_receipt #>> '{device,serial}','')), ''), t.device_serial);
  if v_brand is null or v_model is null then raise exception 'invalid_device'; end if;
  insert into public.service_unit_receipts(ticket_id, received_by, received_by_name, physical_check, condition_notes, accessories, photos, notes)
  values (p_ticket, auth.uid(), (select full_name from public.profiles where id = auth.uid()),
    coalesce(p_receipt -> 'physical_check', '{}'::jsonb), btrim(p_receipt ->> 'condition_notes'),
    case when jsonb_typeof(p_receipt -> 'accessories') = 'array' then p_receipt -> 'accessories' else '[]'::jsonb end,
    public._svc_photos(p_ticket, p_receipt -> 'photos'), nullif(btrim(coalesce(p_receipt ->> 'notes','')), ''));
  update public.service_tickets set unit_handed_over_at = coalesce(unit_handed_over_at, now()), device_origin = v_origin,
    device_brand = v_brand, device_model = v_model, device_serial = v_serial,
    assigned_to = coalesce(p_assigned, assigned_to), ticket_type = case when ticket_type = 'keluhan' then 'servis_berbayar' else ticket_type end,
    intake_channel = coalesce(intake_channel, 'online')
  where id = p_ticket;
  perform public._svc_note(p_ticket, 'penerimaan', 'Unit diterima secara fisik di toko. Kondisi dan kelengkapan dicatat.');
  perform public._svc_status(p_ticket, 'menunggu_teknisi', 'Laptop sudah diterima di toko. Menunggu pemeriksaan teknisi (pemeriksaan awal gratis).');
  perform public.log_audit(t.branch_id, 'service.receive', 'service_tickets', p_ticket, '{}'::jsonb);
end $$;

create or replace function public.svc_attach_receipt_photos(p_ticket uuid, p_photos jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  update public.service_unit_receipts set photos = public._svc_photos(p_ticket, p_photos) where ticket_id = p_ticket;
  if not found then raise exception 'receipt_required'; end if;
end $$;

create or replace function public.svc_classify_ticket(p_ticket uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if t.ticket_type <> 'keluhan' then raise exception 'wrong_type'; end if;
  if t.status not in ('baru','menunggu_verifikasi_cs','menunggu_teknisi') or t.unit_handed_over_at is not null then raise exception 'wrong_status'; end if;
  update public.service_tickets set ticket_type = 'servis_berbayar', converted_from = 'keluhan', intake_channel = coalesce(intake_channel, 'online') where id = p_ticket;
  perform public._svc_note(p_ticket, 'konversi', 'Keluhan portal diproses sebagai permintaan servis umum.' || coalesce(' ' || nullif(btrim(p_note),''), ''));
  perform public._svc_status(p_ticket, 'menunggu_unit_diserahkan',
    'Pengajuan Anda sudah diperiksa. Silakan bawa laptop ke Adrian Laptop Store Cidodol. Pemeriksaan awal dan diagnosis tidak dipungut biaya.');
end $$;

create or replace function public.svc_assign(p_ticket uuid, p_tech uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if t.status in ('selesai','dibatalkan') then raise exception 'wrong_status'; end if;
  if p_tech is not null and not exists (select 1 from public.profiles where id = p_tech and role = 'technician' and active) then
    raise exception 'invalid_technician_assignment';
  end if;
  update public.service_tickets set assigned_to = p_tech where id = p_ticket;
  perform public._svc_note(p_ticket, 'catatan', case when p_tech is null then 'Penugasan teknisi dilepas.' else 'Tiket ditugaskan ke teknisi: ' || coalesce((select full_name from public.profiles where id = p_tech), '-') end);
end $$;

create or replace function public.svc_add_note(p_ticket uuid, p_kind text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  if p_kind not in ('catatan','komunikasi') then raise exception 'invalid_kind'; end if;
  if length(btrim(coalesce(p_note,''))) < 3 then raise exception 'invalid_note'; end if;
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff','technician']::public.app_role[]);
  if p_kind = 'komunikasi' and public.auth_role() = 'technician' then raise exception 'forbidden_role' using errcode = '42501'; end if;
  perform public._svc_note(p_ticket, p_kind, btrim(p_note));
end $$;

-- ============ Teknisi: pemeriksaan & diagnosis ============
create or replace function public.svc_tech_start(p_ticket uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','technician']::public.app_role[]);
  if t.status <> 'menunggu_teknisi' then raise exception 'wrong_status'; end if;
  if not exists (select 1 from public.service_unit_receipts where ticket_id = p_ticket)
     and not exists (select 1 from public.service_claim_intake where ticket_id = p_ticket and unit_handed_over) then
    raise exception 'unit_not_received';
  end if;
  if public.auth_role() = 'technician' and t.assigned_to is null then update public.service_tickets set assigned_to = auth.uid() where id = p_ticket; end if;
  perform public._svc_status(p_ticket, 'pemeriksaan_awal', 'Teknisi mulai memeriksa unit. Diagnosis awal tidak dipungut biaya.');
end $$;

create or replace function public.svc_save_diagnosis(p_ticket uuid, p_report jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_id uuid; v_seq int; v_add boolean; e jsonb; v_first jsonb; v_rec text;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','technician']::public.app_role[]);
  if t.status not in ('pemeriksaan_awal','sedang_diperbaiki','menunggu_spare_part') then raise exception 'wrong_status'; end if;
  v_add := t.status <> 'pemeriksaan_awal';
  if length(btrim(coalesce(p_report ->> 'inspection_result',''))) < 3 then raise exception 'invalid_diagnosis'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 20 then raise exception 'items_required'; end if;
  for e in select * from jsonb_array_elements(p_items) loop
    if length(btrim(coalesce(e ->> 'damage',''))) < 3 then raise exception 'invalid_diagnosis'; end if;
  end loop;
  v_rec := nullif(p_report ->> 'warranty_recommendation','');
  if v_rec is not null and v_rec not in ('ditanggung','tidak_ditanggung','perlu_pemeriksaan_lanjutan') then raise exception 'invalid_diagnosis'; end if;
  select coalesce(max(seq),0) + 1 into v_seq from public.service_diagnoses where ticket_id = p_ticket;
  insert into public.service_diagnoses(ticket_id, seq, is_additional, complaint, inspection_result, est_days, recommendation, customer_summary, notes, photos, created_by)
  values (p_ticket, v_seq, v_add, nullif(btrim(coalesce(p_report ->> 'complaint','')), ''), btrim(p_report ->> 'inspection_result'),
    nullif(p_report ->> 'est_days','')::int, nullif(btrim(coalesce(p_report ->> 'recommendation','')), ''),
    nullif(btrim(coalesce(p_report ->> 'customer_summary','')), ''), nullif(btrim(coalesce(p_report ->> 'notes','')), ''),
    public._svc_photos(p_ticket, p_report -> 'photos'), auth.uid())
  returning id into v_id;
  for e in select * from jsonb_array_elements(p_items) loop
    insert into public.service_diagnosis_items(diagnosis_id, damage, cause, component, recommendation)
    values (v_id, btrim(e ->> 'damage'), nullif(btrim(coalesce(e ->> 'cause','')), ''), nullif(btrim(coalesce(e ->> 'component','')), ''), nullif(btrim(coalesce(e ->> 'recommendation','')), ''));
  end loop;
  v_first := p_items -> 0;
  update public.service_tickets set
    diagnosis_summary = coalesce(nullif(btrim(coalesce(p_report ->> 'customer_summary','')), ''), diagnosis_summary),
    damage_cause = coalesce(nullif(btrim(coalesce(v_first ->> 'cause','')), ''), damage_cause),
    warranty_recommendation = coalesce(v_rec, warranty_recommendation)
  where id = p_ticket;
  perform public._svc_note(p_ticket, 'diagnosis', (case when v_add then 'Diagnosis tambahan #' else 'Diagnosis #' end) || v_seq || ' dicatat teknisi (' || jsonb_array_length(p_items) || ' temuan).');
  if t.ticket_type = 'klaim_garansi' and not v_add and coalesce(t.warranty_decision,'menunggu_verifikasi') not in ('ditanggung','tidak_ditanggung') then
    update public.service_tickets set warranty_decision = 'menunggu_verifikasi' where id = p_ticket;
    perform public._svc_status(p_ticket, 'menunggu_keputusan_garansi', 'Pemeriksaan teknisi selesai. Customer Service sedang menentukan cakupan garansi.');
  end if;
  return v_id;
end $$;

-- ============ Estimasi ============
create or replace function public._svc_validate_items(p_items jsonb)
returns void language plpgsql immutable set search_path = public as $$
declare e jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50 then raise exception 'items_required'; end if;
  for e in select * from jsonb_array_elements(p_items) loop
    if (e ->> 'kind') not in ('jasa','sparepart') or length(btrim(coalesce(e ->> 'description',''))) < 2
       or coalesce((e ->> 'qty')::numeric, 0) <= 0 or coalesce((e ->> 'unit_price')::numeric, -1) < 0
       or (e ->> 'qty')::numeric > 9999 or (e ->> 'unit_price')::numeric > 1000000000 then
      raise exception 'invalid_items';
    end if;
  end loop;
end $$;

create or replace function public.svc_create_estimate(p_ticket uuid, p_items jsonb, p_est_days int, p_note text, p_customer_note text, p_additional boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_kind text; v_ver int; v_id uuid; v_total numeric; e jsonb; v_diag uuid; v_prev boolean;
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
  update public.service_estimates set status = 'digantikan' where ticket_id = p_ticket and kind = v_kind and status in ('siap_dikirim','terkirim');
  select coalesce(max(version),0) + 1 into v_ver from public.service_estimates where ticket_id = p_ticket;
  select coalesce(sum(round((x ->> 'qty')::numeric * (x ->> 'unit_price')::numeric, 2)), 0) into v_total from jsonb_array_elements(p_items) x;
  insert into public.service_estimates(ticket_id, version, kind, status, diagnosis_id, est_days, total, tech_note, customer_note, created_by)
  values (p_ticket, v_ver, v_kind, 'siap_dikirim', v_diag, p_est_days, v_total, nullif(btrim(coalesce(p_note,'')), ''), nullif(btrim(coalesce(p_customer_note,'')), ''), auth.uid())
  returning id into v_id;
  for e in select * from jsonb_array_elements(p_items) loop
    insert into public.service_estimate_items(estimate_id, kind, description, product_id, qty, unit_price)
    values (v_id, e ->> 'kind', btrim(e ->> 'description'), nullif(e ->> 'product_id','')::uuid, (e ->> 'qty')::numeric, (e ->> 'unit_price')::numeric);
  end loop;
  perform public._svc_note(p_ticket, 'estimasi', 'Estimasi versi ' || v_ver || ' (' || v_kind || ') dibuat teknisi. Menunggu pemeriksaan dan pengiriman oleh Customer Service.');
  if v_prev and t.status = 'menunggu_persetujuan_customer' then
    perform public._svc_status(p_ticket, case when p_additional then 'sedang_diperbaiki' else 'pemeriksaan_awal' end::public.ticket_status,
      'Estimasi sebelumnya diganti revisi baru dan sedang diperiksa toko.');
  end if;
  return v_id;
end $$;

create or replace function public.svc_send_estimate(p_estimate uuid, p_customer_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare e public.service_estimates%rowtype; t public.service_tickets%rowtype;
begin
  select * into e from public.service_estimates where id = p_estimate for update;
  if not found then raise exception 'estimate_not_found'; end if;
  t := public._svc_lock(e.ticket_id, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if e.status <> 'siap_dikirim' then raise exception 'estimate_not_ready'; end if;
  if not exists (select 1 from public.service_estimate_items where estimate_id = p_estimate) then raise exception 'items_required'; end if;
  update public.service_estimates set status = 'terkirim', sent_by = auth.uid(), sent_at = now(),
    customer_note = coalesce(nullif(btrim(coalesce(p_customer_note,'')), ''), customer_note) where id = p_estimate;
  perform public._svc_status(e.ticket_id, 'menunggu_persetujuan_customer',
    'Estimasi biaya versi ' || e.version || ' telah dikirim. Mohon tinjau lalu setujui atau tolak di portal atau langsung di toko. Pekerjaan berbayar baru dimulai setelah Anda menyetujui.');
  perform public.log_audit(t.branch_id, 'service.estimate.send', 'service_estimates', p_estimate, jsonb_build_object('version', e.version, 'total', e.total));
end $$;

create or replace function public._svc_decide(p_estimate uuid, p_approve boolean, p_note text, p_via text, p_customer uuid, p_customer_user uuid, p_recorder uuid)
returns void language plpgsql security definer set search_path = public as $$
declare e public.service_estimates%rowtype; t public.service_tickets%rowtype;
begin
  select * into e from public.service_estimates where id = p_estimate for update;
  if not found then raise exception 'estimate_not_found'; end if;
  select * into t from public.service_tickets where id = e.ticket_id for update;
  if e.status <> 'terkirim' then raise exception 'estimate_not_decidable'; end if;
  if t.status <> 'menunggu_persetujuan_customer' then raise exception 'wrong_status'; end if;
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
    perform public._svc_status(e.ticket_id, 'sedang_diperbaiki', 'Estimasi versi ' || e.version || ' disetujui. Teknisi dapat memulai pekerjaan.');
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

create or replace function public.svc_record_estimate_decision(p_estimate uuid, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare e public.service_estimates%rowtype; t public.service_tickets%rowtype;
begin
  select * into e from public.service_estimates where id = p_estimate;
  if not found then raise exception 'estimate_not_found'; end if;
  t := public._svc_lock(e.ticket_id, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if length(btrim(coalesce(p_note,''))) < 3 then raise exception 'invalid_note'; end if;
  perform public._svc_decide(p_estimate, p_approve, p_note, 'dicatat_cs', t.customer_id, null, auth.uid());
end $$;

create or replace function public.customer_decide_estimate(p_estimate uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare e public.service_estimates%rowtype; t public.service_tickets%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into e from public.service_estimates where id = p_estimate;
  if not found then raise exception 'estimate_not_found'; end if;
  select * into t from public.service_tickets where id = e.ticket_id;
  if not exists (select 1 from public.customer_accounts ca where ca.user_id = auth.uid() and ca.customer_id = t.customer_id) then
    raise exception 'estimate_not_found';
  end if;
  if not p_approve and length(btrim(coalesce(p_note,''))) < 3 then raise exception 'reason_required'; end if;
  perform public._svc_decide(p_estimate, p_approve, p_note, 'portal', t.customer_id, auth.uid(), null);
end $$;

-- ============ Keputusan garansi (CS/admin) ============
create or replace function public.svc_decide_warranty(p_ticket uuid, p_decision text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if t.ticket_type <> 'klaim_garansi' then raise exception 'wrong_type'; end if;
  if p_decision not in ('menunggu_verifikasi','ditanggung','tidak_ditanggung') then raise exception 'invalid_decision'; end if;
  if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'reason_required'; end if;
  if t.warranty_decision in ('ditanggung','tidak_ditanggung') then raise exception 'warranty_already_decided'; end if;
  if p_decision = 'menunggu_verifikasi' then
    update public.service_tickets set warranty_decision = 'menunggu_verifikasi', warranty_decision_by = auth.uid(), warranty_decision_at = now(), warranty_decision_reason = btrim(p_reason) where id = p_ticket;
    perform public._svc_note(p_ticket, 'garansi', 'Keputusan garansi ditunda (menunggu verifikasi): ' || btrim(p_reason));
    return;
  end if;
  if t.status <> 'menunggu_keputusan_garansi' then raise exception 'wrong_status'; end if;
  update public.service_tickets set warranty_decision = p_decision, warranty_coverage = p_decision,
    warranty_decision_by = auth.uid(), warranty_decision_at = now(), warranty_decision_reason = btrim(p_reason) where id = p_ticket;
  perform public._svc_note(p_ticket, 'garansi', 'Keputusan garansi: ' || upper(replace(p_decision,'_',' ')) || '. Alasan: ' || btrim(p_reason) ||
    coalesce(' (rekomendasi teknisi: ' || replace(t.warranty_recommendation,'_',' ') || ')', ''));
  if p_decision = 'ditanggung' then
    perform public._svc_status(p_ticket, 'sedang_diperbaiki', 'Klaim DITANGGUNG garansi. Perbaikan dimulai tanpa biaya untuk Anda.');
  else
    update public.service_tickets set ticket_type = 'servis_berbayar', converted_from = 'klaim_garansi' where id = p_ticket;
    perform public._svc_note(p_ticket, 'konversi', 'Jenis layanan diubah dari klaim garansi menjadi servis berbayar pada tiket yang sama.');
    perform public._svc_status(p_ticket, 'pemeriksaan_awal',
      'Kerusakan tidak termasuk cakupan garansi. Anda dapat melanjutkan sebagai servis berbayar; estimasi biaya akan dikirim untuk persetujuan Anda. Diagnosis awal tidak dipungut biaya.');
  end if;
  perform public.log_audit(t.branch_id, 'service.warranty.decide', 'service_tickets', p_ticket, jsonb_build_object('decision', p_decision));
end $$;

-- ============ Teknisi: perbaikan, spare part, QC ============
create or replace function public.svc_tech_status(p_ticket uuid, p_to public.ticket_status, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','technician']::public.app_role[]);
  if p_to not in ('menunggu_spare_part','sedang_diperbaiki','pengujian_hasil') then raise exception 'invalid_transition'; end if;
  if p_to = 'menunggu_spare_part' and length(btrim(coalesce(p_note,''))) < 3 then raise exception 'invalid_note'; end if;
  if p_to in ('sedang_diperbaiki','pengujian_hasil') and public._svc_pending_estimate(p_ticket) then raise exception 'work_locked'; end if;
  if p_to = 'pengujian_hasil' and not exists (select 1 from public.service_repair_logs where ticket_id = p_ticket) then raise exception 'repair_log_required'; end if;
  perform public._svc_status(p_ticket, p_to, case p_to
    when 'menunggu_spare_part' then 'Pekerjaan tertunda menunggu spare part: ' || btrim(p_note)
    when 'pengujian_hasil' then 'Perbaikan selesai. Unit menjalani pengujian akhir (QC).'
    else 'Spare part tersedia. Perbaikan dilanjutkan.' end);
end $$;

create or replace function public.svc_log_repair(p_ticket uuid, p_log jsonb, p_parts jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_id uuid; e jsonb; v_s timestamptz; v_f timestamptz;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','technician']::public.app_role[]);
  if t.status <> 'sedang_diperbaiki' then raise exception 'wrong_status'; end if;
  if public._svc_pending_estimate(p_ticket) then raise exception 'work_locked'; end if;
  if not public._svc_has_new_work_basis(p_ticket) then raise exception 'no_approved_estimate'; end if;
  if length(btrim(coalesce(p_log ->> 'action',''))) < 3 then raise exception 'invalid_note'; end if;
  v_s := nullif(p_log ->> 'started_at','')::timestamptz; v_f := nullif(p_log ->> 'finished_at','')::timestamptz;
  if v_s is not null and v_f is not null and v_f < v_s then raise exception 'invalid_time'; end if;
  insert into public.service_repair_logs(ticket_id, action, started_at, finished_at, result, obstacles, photos, created_by)
  values (p_ticket, btrim(p_log ->> 'action'), v_s, v_f, nullif(btrim(coalesce(p_log ->> 'result','')), ''),
    nullif(btrim(coalesce(p_log ->> 'obstacles','')), ''), public._svc_photos(p_ticket, p_log -> 'photos'), auth.uid())
  returning id into v_id;
  if p_parts is not null and jsonb_typeof(p_parts) = 'array' then
    if jsonb_array_length(p_parts) > 30 then raise exception 'invalid_items'; end if;
    for e in select * from jsonb_array_elements(p_parts) loop
      if length(btrim(coalesce(e ->> 'part_name',''))) < 2 or coalesce((e ->> 'qty')::numeric, 0) <= 0 then raise exception 'invalid_items'; end if;
      insert into public.service_repair_parts(repair_log_id, ticket_id, product_id, part_name, qty, note)
      values (v_id, p_ticket, nullif(e ->> 'product_id','')::uuid, btrim(e ->> 'part_name'), (e ->> 'qty')::numeric, nullif(btrim(coalesce(e ->> 'note','')), ''));
    end loop;
  end if;
  perform public._svc_note(p_ticket, 'tindakan', 'Tindakan perbaikan dicatat teknisi.');
  return v_id;
end $$;

create or replace function public.svc_submit_qc(p_ticket uuid, p_items jsonb, p_notes text default null, p_exception_reason text default null)
returns text language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_run uuid; v_no int; e jsonb; v_fail boolean := false; v_req boolean := false; v_exc boolean := false; v_res text;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','technician']::public.app_role[]);
  if t.status <> 'pengujian_hasil' then raise exception 'wrong_status'; end if;
  if public._svc_pending_estimate(p_ticket) then raise exception 'work_locked'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 40 then raise exception 'items_required'; end if;
  for e in select * from jsonb_array_elements(p_items) loop
    if (e ->> 'result') not in ('lulus','tidak_lulus','tidak_diuji') or length(btrim(coalesce(e ->> 'label',''))) < 2 or length(btrim(coalesce(e ->> 'key',''))) < 1 then
      raise exception 'invalid_items';
    end if;
    if (e ->> 'result') = 'tidak_lulus' then v_fail := true; end if;
    if (e ->> 'key') in ('power_on','main_complaint') and (e ->> 'result') <> 'lulus' then v_req := true; end if;
  end loop;
  if not exists (select 1 from jsonb_array_elements(p_items) x where x ->> 'key' = 'main_complaint') then v_req := true; end if;
  if (v_fail or v_req) and length(btrim(coalesce(p_exception_reason,''))) >= 5 and public.auth_role() in ('super_admin','branch_admin') then
    v_exc := true;
  elsif v_fail or v_req then v_res := 'tidak_lulus'; end if;
  v_res := coalesce(v_res, 'lulus');
  select coalesce(max(run_no),0) + 1 into v_no from public.service_qc_runs where ticket_id = p_ticket;
  insert into public.service_qc_runs(ticket_id, run_no, result, exception_reason, exception_by, notes, created_by)
  values (p_ticket, v_no, v_res, case when v_exc then btrim(p_exception_reason) end, case when v_exc then auth.uid() end,
    nullif(btrim(coalesce(p_notes,'')), ''), auth.uid()) returning id into v_run;
  for e in select * from jsonb_array_elements(p_items) loop
    insert into public.service_qc_items(run_id, item_key, label, result) values (v_run, e ->> 'key', btrim(e ->> 'label'), e ->> 'result');
  end loop;
  perform public._svc_note(p_ticket, 'qc', 'QC #' || v_no || ': ' || upper(replace(v_res,'_',' ')) || case when v_exc then ' (dengan pengecualian yang disetujui admin)' else '' end);
  if v_res = 'lulus' then
    perform public._svc_status(p_ticket, 'siap_diambil', 'Pengujian akhir lulus. Laptop siap diambil; kami akan menghubungi Anda.');
  else
    perform public._svc_status(p_ticket, 'sedang_diperbaiki', 'Pengujian akhir belum lulus. Unit dikembalikan ke proses perbaikan.');
  end if;
  return v_res;
end $$;

-- ============ CS: penyelesaian tanpa tagihan, pengembalian, pembatalan ============
create or replace function public.svc_confirm_no_charge(p_ticket uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if t.status <> 'siap_diambil' then raise exception 'wrong_status'; end if;
  if public._svc_approved_total(p_ticket) > 0 then raise exception 'billing_required'; end if;
  if t.ticket_type = 'servis_berbayar' then raise exception 'billing_required'; end if;
  perform public._svc_status(p_ticket, 'menunggu_pengambilan', 'Klaim garansi ditanggung penuh, tidak ada tagihan. Laptop siap diambil di toko.');
end $$;

create or replace function public.svc_prepare_return(p_ticket uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if t.status <> 'estimasi_ditolak' then raise exception 'wrong_status'; end if;
  perform public._svc_status(p_ticket, 'menunggu_pengambilan', 'Laptop disiapkan untuk dikembalikan tanpa perbaikan dan tanpa biaya diagnosis.');
end $$;

create or replace function public.svc_cancel(p_ticket uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'reason_required'; end if;
  if t.status not in ('baru','menunggu_verifikasi_cs','menunggu_kelengkapan_data','menunggu_unit_diserahkan','menunggu_teknisi','pemeriksaan_awal','menunggu_keputusan_garansi') then
    raise exception 'wrong_status';
  end if;
  update public.service_tickets set resolution = 'Dibatalkan: ' || btrim(p_reason) where id = p_ticket;
  perform public._svc_status(p_ticket, 'dibatalkan', 'Tiket dibatalkan: ' || btrim(p_reason));
  perform public.log_audit(t.branch_id, 'service.cancel', 'service_tickets', p_ticket, jsonb_build_object('reason', btrim(p_reason)));
end $$;

-- ============ Kasir ============
create or replace function public.svc_create_invoice(p_ticket uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_b public.branches%rowtype; v_total numeric; v_id uuid; v_day text; v_no text;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','sales']::public.app_role[]);
  if t.status <> 'siap_diambil' then raise exception 'wrong_status'; end if;
  if exists (select 1 from public.service_invoices where ticket_id = p_ticket and status <> 'dibatalkan') then raise exception 'invoice_exists'; end if;
  v_total := public._svc_approved_total(p_ticket);
  if v_total <= 0 then raise exception 'nothing_to_bill'; end if;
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
  perform public._svc_status(p_ticket, 'menunggu_pembayaran', 'Tagihan ' || v_no || ' telah diterbitkan. Pembayaran dilakukan di kasir saat pengambilan laptop.');
  perform public._svc_note(p_ticket, 'pembayaran', 'Invoice ' || v_no || ' dibuat kasir.');
  perform public.log_audit(t.branch_id, 'service.invoice.create', 'service_invoices', v_id, jsonb_build_object('no', v_no, 'total', v_total));
  return v_id;
end $$;

create or replace function public.svc_record_payment(p_invoice uuid, p_amount numeric, p_method text, p_reference text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare i public.service_invoices%rowtype; t public.service_tickets%rowtype; v_paid numeric; v_id uuid; v_methods jsonb;
begin
  select * into i from public.service_invoices where id = p_invoice for update;
  if not found then raise exception 'invoice_not_found'; end if;
  t := public._svc_lock(i.ticket_id, array['super_admin','branch_admin','sales']::public.app_role[]);
  if i.status in ('dibatalkan','dibayar') then raise exception 'invoice_not_payable'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  select value into v_methods from public.app_settings where key = 'payment_methods';
  if p_method is null or not (coalesce(v_methods, '["Tunai","QRIS","Transfer Bank","Kartu Debit"]'::jsonb) ? p_method) then raise exception 'invalid_payment_method'; end if;
  if p_method <> 'Tunai' and length(btrim(coalesce(p_reference,''))) < 3 then raise exception 'reference_required'; end if;
  select coalesce(sum(amount),0) into v_paid from public.service_payments where invoice_id = p_invoice and status = 'aktif';
  if v_paid + p_amount > i.total then raise exception 'overpayment'; end if;
  insert into public.service_payments(invoice_id, amount, method, reference, received_by)
  values (p_invoice, p_amount, p_method, nullif(btrim(coalesce(p_reference,'')), ''), auth.uid()) returning id into v_id;
  update public.service_invoices set status = case when v_paid + p_amount = total then 'dibayar' else 'sebagian' end where id = p_invoice;
  perform public._svc_note(i.ticket_id, 'pembayaran', 'Pembayaran Rp' || to_char(p_amount, 'FM999G999G999G990') || ' (' || p_method || ') dicatat kasir.');
  if v_paid + p_amount = i.total then
    perform public._svc_status(i.ticket_id, 'menunggu_pengambilan', 'Pembayaran lunas. Laptop dapat diambil di toko.');
  end if;
  perform public.log_audit(i.branch_id, 'service.payment', 'service_payments', v_id, jsonb_build_object('amount', p_amount, 'method', p_method));
  return v_id;
end $$;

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
  update public.service_invoices set status = case when v_paid = 0 then 'belum_dibayar' when v_paid < total then 'sebagian' else 'dibayar' end where id = i.id;
  perform public._svc_note(i.ticket_id, 'pembayaran', 'Pembayaran Rp' || to_char(p.amount, 'FM999G999G999G990') || ' direversal admin. Alasan: ' || btrim(p_reason));
  if t.status = 'menunggu_pengambilan' and v_paid < i.total then
    perform public._svc_status(i.ticket_id, 'menunggu_pembayaran', 'Pembayaran dibatalkan; tagihan kembali belum lunas.');
  end if;
  perform public.log_audit(i.branch_id, 'service.payment.reverse', 'service_payments', p_payment, jsonb_build_object('reason', btrim(p_reason)));
end $$;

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
  perform public.log_audit(i.branch_id, 'service.invoice.void', 'service_invoices', p_invoice, jsonb_build_object('reason', btrim(p_reason)));
end $$;

create or replace function public.svc_handover(p_ticket uuid, p_received_by text, p_note text default null, p_waiver_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.service_tickets%rowtype; v_inv public.service_invoices%rowtype; v_waive boolean := false;
begin
  t := public._svc_lock(p_ticket, array['super_admin','branch_admin','service_staff','sales']::public.app_role[]);
  if length(btrim(coalesce(p_received_by,''))) < 2 then raise exception 'receiver_required'; end if;
  select * into v_inv from public.service_invoices where ticket_id = p_ticket and status <> 'dibatalkan';
  if t.status = 'menunggu_pembayaran' then
    if public.auth_role() in ('super_admin','branch_admin') and length(btrim(coalesce(p_waiver_reason,''))) >= 5 then v_waive := true;
    else raise exception 'unpaid_invoice'; end if;
  elsif t.status <> 'menunggu_pengambilan' then raise exception 'wrong_status';
  elsif found and v_inv.status <> 'dibayar' then raise exception 'unpaid_invoice'; end if;
  insert into public.service_handovers(ticket_id, handed_by, received_by_name, note, payment_waiver_reason, waived_by)
  values (p_ticket, auth.uid(), btrim(p_received_by), nullif(btrim(coalesce(p_note,'')), ''), case when v_waive then btrim(p_waiver_reason) end, case when v_waive then auth.uid() end);
  update public.service_tickets set unit_picked_up_at = now(), resolution = coalesce(resolution, 'Laptop diserahkan kepada pelanggan.') where id = p_ticket;
  perform public._svc_note(p_ticket, 'serah_terima', 'Laptop diserahkan kepada ' || btrim(p_received_by) || case when v_waive then ' dengan pembebasan tagihan (otorisasi admin).' else '.' end);
  perform public._svc_status(p_ticket, 'selesai', 'Laptop telah diserahkan. Terima kasih telah mempercayakan servis kepada Adrian Laptop Store.');
  perform public.log_audit(t.branch_id, 'service.handover', 'service_tickets', p_ticket, jsonb_build_object('waived', v_waive));
end $$;

-- ============ Portal customer: informasi servis yang boleh dibagikan ============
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

-- ============ Menonaktifkan jalur lama yang bertentangan dengan aturan (teknisi memutus garansi / menutup tiket) ============
create or replace function public.staff_record_claim_diagnosis(p_ticket uuid, p_summary text, p_damage_cause text, p_coverage text, p_paid_estimate numeric default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin raise exception 'use_new_workflow'; end $$;
create or replace function public.staff_update_claim_progress(p_ticket uuid, p_status public.ticket_status, p_note text, p_eta date default null, p_resolution text default null, p_test_result text default null)
returns void language plpgsql security definer set search_path = public as $$
begin raise exception 'use_new_workflow'; end $$;
create or replace function public.customer_decide_paid_service(p_ticket uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
begin raise exception 'use_new_workflow'; end $$;

-- ============ Data lama: estimasi satu-angka dipindahkan menjadi estimasi versi 1 ============
insert into public.service_estimates(ticket_id, version, kind, status, total, customer_note, created_by, sent_at, decided_at)
select t.id, 1, 'awal',
  case t.customer_approval when 'setuju' then 'disetujui' when 'menolak' then 'ditolak' else 'terkirim' end,
  t.paid_estimate, 'Estimasi dari sistem sebelumnya.', t.created_by, now(),
  case when t.customer_approval in ('setuju','menolak') then now() end
from public.service_tickets t
where t.paid_estimate is not null and t.paid_estimate > 0 and t.customer_approval in ('menunggu','setuju','menolak')
  and not exists (select 1 from public.service_estimates e where e.ticket_id = t.id);
insert into public.service_estimate_items(estimate_id, kind, description, qty, unit_price)
select e.id, 'jasa', 'Biaya servis (estimasi dari sistem sebelumnya)', 1, e.total from public.service_estimates e
where e.customer_note = 'Estimasi dari sistem sebelumnya.' and not exists (select 1 from public.service_estimate_items i where i.estimate_id = e.id);
insert into public.service_estimate_decisions(estimate_id, decision, amount, version, decided_via, customer_id, note)
select e.id, case e.status when 'disetujui' then 'setuju' else 'tolak' end, case e.status when 'disetujui' then e.total else 0 end, e.version, 'portal', t.customer_id, 'Data dari sistem sebelumnya.'
from public.service_estimates e join public.service_tickets t on t.id = e.ticket_id
where e.customer_note = 'Estimasi dari sistem sebelumnya.' and e.status in ('disetujui','ditolak')
  and not exists (select 1 from public.service_estimate_decisions d where d.estimate_id = e.id);

-- ============ Hak eksekusi ============
do $$ declare f text; begin
  foreach f in array array['_svc_lock(uuid,app_role[])','_svc_note(uuid,text,text)','_svc_status(uuid,ticket_status,text)','_svc_photos(uuid,jsonb)',
    '_svc_approved_total(uuid)','_svc_pending_estimate(uuid)','_svc_has_new_work_basis(uuid)','_svc_validate_items(jsonb)','_svc_actor()',
    '_svc_decide(uuid,boolean,text,text,uuid,uuid,uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['svc_create_walkin(uuid,jsonb,text,jsonb,uuid,text,text,jsonb,uuid)','svc_receive_unit(uuid,jsonb,uuid)','svc_classify_ticket(uuid,text)','svc_attach_receipt_photos(uuid,jsonb)',
    'svc_assign(uuid,uuid)','svc_add_note(uuid,text,text)','svc_tech_start(uuid)','svc_save_diagnosis(uuid,jsonb,jsonb)',
    'svc_create_estimate(uuid,jsonb,int,text,text,boolean)','svc_send_estimate(uuid,text)','svc_record_estimate_decision(uuid,boolean,text)',
    'customer_decide_estimate(uuid,boolean,text)','svc_decide_warranty(uuid,text,text)','svc_tech_status(uuid,ticket_status,text)',
    'svc_log_repair(uuid,jsonb,jsonb)','svc_submit_qc(uuid,jsonb,text,text)','svc_confirm_no_charge(uuid)','svc_prepare_return(uuid)','svc_cancel(uuid,text)',
    'svc_create_invoice(uuid)','svc_record_payment(uuid,numeric,text,text)','svc_reverse_payment(uuid,text)','svc_void_invoice(uuid,text)',
    'svc_handover(uuid,text,text,text)','customer_ticket_service_info(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
