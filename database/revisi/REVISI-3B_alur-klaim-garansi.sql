-- REVISI 3B: Portal garansi customer + verifikasi pembelian + penerimaan fisik + diagnosis teknisi.
-- Jalankan setelah REVISI-3A_status-klaim-garansi.sql dan setelah revisi akun customer sebelumnya.
-- Script ini dirancang untuk database Adrian Laptop Store yang sudah memakai skema awal.

-- 1. Jenis tiket dan kolom diagnosis yang dapat ditampilkan secara aman kepada customer.
alter table public.service_tickets
  add column if not exists ticket_type text not null default 'keluhan'
    check (ticket_type in ('keluhan','klaim_garansi','servis_berbayar')),
  add column if not exists diagnosis_summary text,
  add column if not exists damage_cause text,
  add column if not exists warranty_coverage text
    check (warranty_coverage is null or warranty_coverage in ('ditanggung','tidak_ditanggung','perlu_pemeriksaan_lanjutan')),
  add column if not exists paid_estimate numeric(14,2) check (paid_estimate is null or paid_estimate >= 0),
  add column if not exists customer_approval text
    check (customer_approval is null or customer_approval in ('menunggu','setuju','menolak')),
  add column if not exists repair_test_result text,
  add column if not exists unit_handed_over_at timestamptz,
  add column if not exists unit_picked_up_at timestamptz;

-- 2. Permintaan penghubungan pembelian lama ke akun customer.
-- Customer hanya mengirim nomor invoice dan nomor telepon; verifikasi akhir tetap dilakukan CS.
create table if not exists public.customer_purchase_link_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_no text not null,
  buyer_name_input text not null,
  buyer_phone_input text not null,
  customer_note text,
  status text not null default 'menunggu_verifikasi'
    check (status in ('menunggu_verifikasi','disetujui','ditolak')),
  sale_id uuid references public.sales(id),
  branch_id uuid references public.branches(id),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  reviewer_note text,
  created_at timestamptz not null default now()
);
create index if not exists customer_purchase_link_requests_status_idx
  on public.customer_purchase_link_requests(status, created_at desc);
alter table public.customer_purchase_link_requests enable row level security;
revoke all on public.customer_purchase_link_requests from anon, authenticated;

-- Satu akun customer dapat memiliki beberapa transaksi, termasuk pembelian dari cabang/periode berbeda.
create table if not exists public.customer_purchase_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  sale_id uuid not null references public.sales(id) on delete cascade,
  request_id uuid references public.customer_purchase_link_requests(id),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz not null default now(),
  unique(user_id, sale_id),
  unique(sale_id)
);
alter table public.customer_purchase_links enable row level security;
revoke all on public.customer_purchase_links from anon, authenticated;

-- 3. Data penerimaan fisik dan checklist awal CS.
create table if not exists public.service_claim_intake (
  ticket_id uuid primary key references public.service_tickets(id) on delete cascade,
  invoice_verified boolean not null default false,
  buyer_identity_verified boolean not null default false,
  unit_match_verified boolean not null default false,
  unit_handed_over boolean not null default false,
  physical_check jsonb not null default '{}'::jsonb,
  condition_notes text,
  accessories_received jsonb not null default '[]'::jsonb,
  customer_statement text,
  initial_assessment text,
  checked_by uuid references public.profiles(id),
  checked_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.service_claim_intake enable row level security;
revoke all on public.service_claim_intake from anon, authenticated;

-- 4. Customer meminta penghubungan invoice. Tidak menghubungkan akun secara otomatis.
create or replace function public.customer_request_purchase_link(
  p_invoice_no text, p_buyer_name text, p_buyer_phone text, p_note text default null
) returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.customer_accounts where user_id = auth.uid()) then
    raise exception 'customer_account_not_found';
  end if;
  if length(btrim(coalesce(p_invoice_no,''))) < 5
     or length(btrim(coalesce(p_buyer_name,''))) < 3
     or length(regexp_replace(coalesce(p_buyer_phone,''), '\D', '', 'g')) < 8 then
    raise exception 'invalid_purchase_link_data';
  end if;
  if exists (
    select 1 from public.customer_purchase_link_requests
    where user_id = auth.uid() and upper(invoice_no) = upper(btrim(p_invoice_no))
      and status = 'menunggu_verifikasi'
  ) then raise exception 'purchase_link_pending'; end if;
  insert into public.customer_purchase_link_requests(user_id, invoice_no, buyer_name_input, buyer_phone_input, customer_note)
  values (auth.uid(), upper(btrim(p_invoice_no)), btrim(p_buyer_name), btrim(p_buyer_phone), nullif(btrim(coalesce(p_note,'')),''))
  returning id into v_id;
  return v_id;
end $$;

-- 5. Antrean permintaan pembelian untuk petugas CS. Data hanya untuk cabang yang boleh diakses petugas.
create or replace function public.staff_purchase_link_queue()
returns table(
  id uuid, invoice_no text, buyer_name_input text, buyer_phone_input text, customer_note text,
  status text, created_at timestamptz, user_name text, user_phone text,
  sale_id uuid, sale_customer_name text, sale_customer_phone text, sale_branch_name text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['super_admin','branch_admin','service_staff']::public.app_role[]) then
    raise exception 'forbidden_role' using errcode = '42501';
  end if;
  return query
  select r.id, r.invoice_no, r.buyer_name_input, r.buyer_phone_input, r.customer_note,
         r.status, r.created_at, own.name, own.phone,
         s.id, sold.name, sold.phone, b.name
  from public.customer_purchase_link_requests r
  left join public.customer_accounts ca on ca.user_id = r.user_id
  left join public.customers own on own.id = ca.customer_id
  left join public.sales s on upper(s.invoice_no) = upper(r.invoice_no)
  left join public.customers sold on sold.id = s.customer_id
  left join public.branches b on b.id = s.branch_id
  where r.status = 'menunggu_verifikasi'
    and (s.id is null or public.can_access_branch(s.branch_id))
  order by r.created_at asc;
end $$;

-- 6. CS menyetujui/menolak penghubungan pembelian setelah memeriksa nota dan identitas.
create or replace function public.staff_decide_purchase_link(p_request uuid, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_r public.customer_purchase_link_requests%rowtype; v_sale public.sales%rowtype; v_sale_found boolean := false;
begin
  select * into v_r from public.customer_purchase_link_requests where id = p_request for update;
  if not found or v_r.status <> 'menunggu_verifikasi' then raise exception 'purchase_link_request_not_found'; end if;
  if not has_role(array['super_admin','branch_admin','service_staff']::public.app_role[])
     or (v_r.sale_id is not null and not public.can_access_branch(v_r.branch_id)) then
    raise exception 'forbidden_role' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_note,''))) < 5 then raise exception 'review_note_required'; end if;
  select * into v_sale from public.sales where upper(invoice_no) = upper(v_r.invoice_no) for update;
  v_sale_found := found;
  if v_sale_found and not public.can_access_branch(v_sale.branch_id) then
    raise exception 'forbidden_branch' using errcode = '42501';
  end if;
  if p_approve then
    if not v_sale_found or v_sale.status <> 'completed' or v_sale.customer_id is null then raise exception 'sale_not_eligible'; end if;
    if exists (select 1 from public.customer_purchase_links where sale_id = v_sale.id and user_id <> v_r.user_id) then
      raise exception 'purchase_already_linked';
    end if;
    insert into public.customer_purchase_links(user_id, sale_id, request_id, approved_by, approved_at)
    values (v_r.user_id, v_sale.id, v_r.id, auth.uid(), now())
    on conflict (user_id, sale_id) do nothing;
    -- Beri customer record cabang transaksi agar petugas cabang dapat melihat data customer pada tiket.
    update public.customers c set branch_id = v_sale.branch_id
    where c.id = (select ca.customer_id from public.customer_accounts ca where ca.user_id = v_r.user_id)
      and c.branch_id is null;
    update public.customer_purchase_link_requests
      set status = 'disetujui', sale_id = v_sale.id, branch_id = v_sale.branch_id,
          reviewed_by = auth.uid(), reviewed_at = now(), reviewer_note = btrim(p_note)
      where id = p_request;
  else
    update public.customer_purchase_link_requests
      set status = 'ditolak', reviewed_by = auth.uid(), reviewed_at = now(), reviewer_note = btrim(p_note)
      where id = p_request;
  end if;
end $$;

-- 7. Daftar laptop/garansi customer yang sudah dihubungkan dan disetujui.
create or replace function public.customer_warranty_list()
returns table(
  warranty_id uuid, unit_id uuid, asset_code text, serial_number text, product_name text,
  invoice_no text, sold_at timestamptz, start_date date, end_date date,
  warranty_state text, sale_id uuid
)
language sql stable security definer set search_path = public as $$
  select w.id, u.id, u.internal_asset_code, u.serial_number, p.name,
         s.invoice_no, s.sold_at, w.start_date, w.end_date,
         case when w.id is null then 'belum_diverifikasi'
              when w.voided then 'dibatalkan'
              when not w.verified then 'belum_diverifikasi'
              when w.end_date < public.today_wib() then 'berakhir'
              else 'aktif' end,
         s.id
  from public.customer_accounts ca
  join public.customer_purchase_links cp on cp.user_id = ca.user_id
  join public.sales s on s.id = cp.sale_id and s.status = 'completed'
  join public.sale_items si on si.sale_id = s.id and si.active = true and si.unit_id is not null
  join public.inventory_units u on u.id = si.unit_id
  join public.products p on p.id = u.product_id
  left join public.warranties w on w.unit_id = u.id and w.sale_id = s.id and w.kind = 'toko'
  where ca.user_id = auth.uid()
  order by s.sold_at desc
$$;

-- 8. Customer membuat klaim online. Status awal wajib menunggu unit diserahkan ke toko.
create or replace function public.customer_create_warranty_claim(p_unit uuid, p_category text, p_description text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_customer uuid; v_sale public.sales%rowtype; v_w public.warranties%rowtype;
        v_unit public.inventory_units%rowtype; v_branch public.branches%rowtype;
        v_ticket uuid; v_day text; v_no text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select customer_id into v_customer from public.customer_accounts where user_id = auth.uid();
  if v_customer is null then raise exception 'customer_account_not_found'; end if;
  if length(btrim(coalesce(p_category,''))) < 2 or length(btrim(coalesce(p_description,''))) < 5 then
    raise exception 'invalid_claim_description';
  end if;
  select u.* into v_unit
  from public.inventory_units u
  join public.sale_items si on si.unit_id = u.id and si.active
  join public.sales s on s.id = si.sale_id and s.status = 'completed'
  join public.customer_purchase_links cp on cp.sale_id = s.id and cp.user_id = auth.uid()
  where u.id = p_unit;
  if not found then raise exception 'unit_not_owned'; end if;
  select s.* into v_sale from public.sales s
  join public.sale_items si on si.sale_id = s.id and si.unit_id = p_unit and si.active
  join public.customer_purchase_links cp on cp.sale_id = s.id and cp.user_id = auth.uid()
  where s.status = 'completed' limit 1;
  select * into v_w from public.warranties where unit_id = p_unit and sale_id = v_sale.id and kind = 'toko' and not voided order by end_date desc limit 1;
  if not found or not v_w.verified then raise exception 'warranty_unverified'; end if;
  if v_w.end_date < public.today_wib() then raise exception 'warranty_expired'; end if;
  if exists (select 1 from public.service_tickets t where t.unit_id = p_unit and t.ticket_type = 'klaim_garansi'
    and t.status not in ('selesai','ditolak','dibatalkan')) then raise exception 'claim_already_open'; end if;
  select * into v_branch from public.branches where id = v_sale.branch_id;
  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_no := 'CLM-' || v_day || '-' || v_branch.code || '-' || lpad(public.next_number('CLM-' || v_branch.code || '-' || v_day)::text, 4, '0');
  insert into public.service_tickets(ticket_no, branch_id, customer_id, unit_id, sale_id, category, description,
    status, warranty_state, created_by, data_origin, ticket_type)
  values (v_no, v_sale.branch_id, v_customer, p_unit, v_sale.id, btrim(p_category), btrim(p_description),
    'menunggu_unit_diserahkan', 'aktif', null, v_sale.data_origin, 'klaim_garansi')
  returning id into v_ticket;
  insert into public.service_claim_intake(ticket_id, customer_statement)
  values (v_ticket, btrim(p_description));
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (v_ticket, 'status', 'menunggu_unit_diserahkan',
    'Pengajuan klaim diterima secara online. Customer wajib membawa laptop dan bukti pembelian ke toko untuk verifikasi serta pemeriksaan fisik.', null);
  return v_ticket;
end $$;

-- 9. CS mencatat pemeriksaan administrasi dan kondisi fisik.
-- Hanya dapat diteruskan ke teknisi bila unit sudah diterima dan seluruh verifikasi wajib benar.
create or replace function public.staff_record_claim_intake(
  p_ticket uuid, p_invoice_verified boolean, p_identity_verified boolean,
  p_unit_match_verified boolean, p_unit_handed_over boolean,
  p_physical_check jsonb, p_condition_notes text, p_accessories jsonb,
  p_customer_statement text, p_initial_assessment text, p_assigned uuid default null, p_customer_update text default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_t public.service_tickets%rowtype; v_status public.ticket_status; v_note text;
begin
  select * into v_t from public.service_tickets where id = p_ticket for update;
  if not found or v_t.ticket_type <> 'klaim_garansi' then raise exception 'claim_not_found'; end if;
  perform public.assert_access(v_t.branch_id, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if p_assigned is not null and not exists (select 1 from public.profiles p where p.id = p_assigned and p.role = 'technician' and p.active) then
    raise exception 'invalid_technician_assignment';
  end if;
  if v_t.unit_handed_over_at is not null and not p_unit_handed_over then
    raise exception 'unit_already_received';
  end if;
  if p_unit_handed_over and not (p_invoice_verified and p_identity_verified and p_unit_match_verified) then
    v_status := 'menunggu_kelengkapan_data';
    v_note := 'Unit sudah diserahkan, tetapi verifikasi nota, identitas, atau kecocokan unit belum lengkap.';
  elsif not p_unit_handed_over then
    v_status := 'menunggu_unit_diserahkan';
    v_note := 'Pemeriksaan fisik belum dapat dilakukan karena unit belum diserahkan ke toko.';
  else
    v_status := 'menunggu_teknisi';
    v_note := 'Verifikasi nota, identitas, kecocokan unit, dan pemeriksaan awal CS selesai. Unit diteruskan ke antrean teknisi.';
  end if;
  insert into public.service_claim_intake(ticket_id, invoice_verified, buyer_identity_verified, unit_match_verified,
    unit_handed_over, physical_check, condition_notes, accessories_received, customer_statement,
    initial_assessment, checked_by, checked_at, updated_at)
  values (p_ticket, coalesce(p_invoice_verified,false), coalesce(p_identity_verified,false), coalesce(p_unit_match_verified,false),
    coalesce(p_unit_handed_over,false), coalesce(p_physical_check,'{}'::jsonb), nullif(btrim(coalesce(p_condition_notes,'')),''),
    coalesce(p_accessories,'[]'::jsonb), nullif(btrim(coalesce(p_customer_statement,'')),''),
    nullif(btrim(coalesce(p_initial_assessment,'')),''), auth.uid(), now(), now())
  on conflict (ticket_id) do update set invoice_verified = excluded.invoice_verified,
    buyer_identity_verified = excluded.buyer_identity_verified, unit_match_verified = excluded.unit_match_verified,
    unit_handed_over = excluded.unit_handed_over, physical_check = excluded.physical_check,
    condition_notes = excluded.condition_notes, accessories_received = excluded.accessories_received,
    customer_statement = excluded.customer_statement, initial_assessment = excluded.initial_assessment,
    checked_by = excluded.checked_by, checked_at = now(), updated_at = now();
  update public.service_tickets set status = v_status, assigned_to = case when v_status = 'menunggu_teknisi' then p_assigned else assigned_to end,
    unit_handed_over_at = case when p_unit_handed_over then coalesce(unit_handed_over_at, now()) else unit_handed_over_at end
  where id = p_ticket;
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (p_ticket, 'status', v_status, v_note, auth.uid());
  if nullif(btrim(coalesce(p_customer_update,'')), '') is not null then
    insert into public.service_ticket_history(ticket_id, kind, note, actor_id)
    values (p_ticket, 'komunikasi', btrim(p_customer_update), auth.uid());
  end if;
  perform public.log_audit(v_t.branch_id, 'claim.intake', 'service_tickets', p_ticket,
    jsonb_build_object('invoice_verified',p_invoice_verified,'identity_verified',p_identity_verified,
      'unit_match_verified',p_unit_match_verified,'unit_handed_over',p_unit_handed_over));
end $$;

-- 10. Teknisi mencatat diagnosis. Keputusan cakupan garansi tidak dibuat oleh CS.
create or replace function public.staff_record_claim_diagnosis(
  p_ticket uuid, p_summary text, p_damage_cause text, p_coverage text,
  p_paid_estimate numeric default null, p_note text default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_t public.service_tickets%rowtype; v_status public.ticket_status; v_note text;
begin
  select * into v_t from public.service_tickets where id = p_ticket for update;
  if not found or v_t.ticket_type <> 'klaim_garansi' then raise exception 'claim_not_found'; end if;
  perform public.assert_access(v_t.branch_id, array['super_admin','branch_admin','technician']::public.app_role[]);
  if v_t.unit_handed_over_at is null then raise exception 'unit_not_handed_over'; end if;
  if not exists (select 1 from public.service_claim_intake i where i.ticket_id = p_ticket and i.unit_handed_over and i.invoice_verified and i.buyer_identity_verified and i.unit_match_verified) then
    raise exception 'claim_intake_not_verified';
  end if;
  if length(btrim(coalesce(p_summary,''))) < 5 or length(btrim(coalesce(p_damage_cause,''))) < 3 then raise exception 'diagnosis_required'; end if;
  if p_coverage not in ('ditanggung','tidak_ditanggung','perlu_pemeriksaan_lanjutan') then raise exception 'invalid_coverage'; end if;
  if p_coverage = 'tidak_ditanggung' and (p_paid_estimate is null or p_paid_estimate < 0) then raise exception 'invalid_estimate'; end if;
  v_status := case when p_coverage = 'ditanggung' then 'sedang_diperbaiki'::public.ticket_status
                   when p_coverage = 'tidak_ditanggung' then 'menunggu_persetujuan_customer'::public.ticket_status
                   else 'pemeriksaan_lanjutan'::public.ticket_status end;
  v_note := case when p_coverage = 'ditanggung' then 'Diagnosis teknisi: kerusakan termasuk cakupan garansi. Perbaikan dilanjutkan.'
                 when p_coverage = 'tidak_ditanggung' then 'Diagnosis teknisi: kerusakan tidak termasuk cakupan garansi. Menunggu keputusan customer atas penawaran servis berbayar.'
                 else 'Teknisi membutuhkan pemeriksaan lanjutan sebelum menentukan cakupan garansi.' end;
  update public.service_tickets set diagnosis_summary = btrim(p_summary), damage_cause = btrim(p_damage_cause),
    warranty_coverage = p_coverage, paid_estimate = p_paid_estimate,
    customer_approval = case when p_coverage = 'tidak_ditanggung' then 'menunggu' else null end,
    status = v_status, technician_notes = coalesce(nullif(btrim(coalesce(p_note,'')),''), technician_notes)
  where id = p_ticket;
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (p_ticket, 'status', v_status, v_note, auth.uid());
  insert into public.service_ticket_history(ticket_id, kind, note, actor_id)
  values (p_ticket, 'komunikasi', 'Hasil pemeriksaan teknisi telah tersedia. Silakan lihat detail klaim atau hubungi Customer Service.', auth.uid());
end $$;

-- 11. Customer menyetujui atau menolak penawaran servis berbayar.
create or replace function public.customer_decide_paid_service(p_ticket uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_status public.ticket_status;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (
    select 1 from public.service_tickets t join public.customer_accounts ca on ca.customer_id = t.customer_id
    where t.id = p_ticket and ca.user_id = auth.uid() and t.ticket_type = 'klaim_garansi'
      and t.status = 'menunggu_persetujuan_customer' and t.warranty_coverage = 'tidak_ditanggung'
  ) then raise exception 'claim_decision_not_available'; end if;
  v_status := case when p_approve then 'sedang_diperbaiki'::public.ticket_status else 'siap_diambil'::public.ticket_status end;
  update public.service_tickets set customer_approval = case when p_approve then 'setuju' else 'menolak' end,
    status = v_status,
    resolution = case when p_approve then resolution else 'Customer menolak penawaran servis berbayar. Unit dikembalikan tanpa perbaikan dan siap diambil di toko.' end
  where id = p_ticket;
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (p_ticket, 'status', v_status,
    case when p_approve then 'Customer menyetujui penawaran servis berbayar.' else 'Customer menolak penawaran servis berbayar. Unit siap diambil kembali tanpa perbaikan.' end,
    null);
end $$;

-- 12. RPC untuk data customer hanya mengembalikan informasi yang aman ditampilkan.
-- Fungsi lama memiliki RETURNS TABLE berbeda; harus di-drop sebelum dibuat ulang.
drop function if exists public.customer_ticket_list();
drop function if exists public.customer_ticket_detail(uuid);
create or replace function public.customer_ticket_list()
returns table(id uuid, ticket_no text, category text, description text, status public.ticket_status,
              received_at date, eta date, warranty_state text, created_at timestamptz, ticket_type text)
language sql stable security definer set search_path = public as $$
  select t.id, t.ticket_no, t.category, t.description, t.status, t.received_at, t.eta,
         t.warranty_state, t.created_at, t.ticket_type
  from public.service_tickets t
  join public.customer_accounts ca on ca.customer_id = t.customer_id
  where ca.user_id = auth.uid()
  order by t.created_at desc
$$;

create or replace function public.customer_ticket_detail(p_ticket uuid)
returns table(id uuid, ticket_no text, category text, description text, status public.ticket_status,
              received_at date, eta date, warranty_state text, resolution text, ticket_type text,
              diagnosis_summary text, warranty_coverage text, paid_estimate numeric, customer_approval text)
language sql stable security definer set search_path = public as $$
  select t.id, t.ticket_no, t.category, t.description, t.status, t.received_at, t.eta,
         t.warranty_state, t.resolution, t.ticket_type, t.diagnosis_summary,
         t.warranty_coverage, t.paid_estimate, t.customer_approval
  from public.service_tickets t
  join public.customer_accounts ca on ca.customer_id = t.customer_id
  where ca.user_id = auth.uid() and t.id = p_ticket
$$;

-- 13. Hak eksekusi RPC. Tabel sensitif tetap tidak diberi akses langsung ke customer.
revoke all on function public.customer_request_purchase_link(text,text,text,text) from public, anon;
revoke all on function public.staff_purchase_link_queue() from public, anon;
revoke all on function public.staff_decide_purchase_link(uuid,boolean,text) from public, anon;
revoke all on function public.customer_warranty_list() from public, anon;
revoke all on function public.customer_create_warranty_claim(uuid,text,text) from public, anon;
revoke all on function public.staff_record_claim_intake(uuid,boolean,boolean,boolean,boolean,jsonb,text,jsonb,text,text,uuid,text) from public, anon;
revoke all on function public.staff_record_claim_diagnosis(uuid,text,text,text,numeric,text) from public, anon;
revoke all on function public.customer_decide_paid_service(uuid,boolean) from public, anon;
revoke all on function public.customer_ticket_list() from public, anon;
revoke all on function public.customer_ticket_detail(uuid) from public, anon;

grant execute on function public.customer_request_purchase_link(text,text,text,text) to authenticated;
grant execute on function public.staff_purchase_link_queue() to authenticated;
grant execute on function public.staff_decide_purchase_link(uuid,boolean,text) to authenticated;
grant execute on function public.customer_warranty_list() to authenticated;
grant execute on function public.customer_create_warranty_claim(uuid,text,text) to authenticated;
grant execute on function public.staff_record_claim_intake(uuid,boolean,boolean,boolean,boolean,jsonb,text,jsonb,text,text,uuid,text) to authenticated;
grant execute on function public.staff_record_claim_diagnosis(uuid,text,text,text,numeric,text) to authenticated;
grant execute on function public.customer_decide_paid_service(uuid,boolean) to authenticated;
grant execute on function public.customer_ticket_list(), public.customer_ticket_detail(uuid) to authenticated;

-- 14. Customer hanya dapat melihat status permintaan penghubungan pembeli miliknya.
create or replace function public.customer_purchase_link_status()
returns table(id uuid, invoice_no text, status text, created_at timestamptz, reviewer_note text)
language sql stable security definer set search_path = public as $$
  select r.id, r.invoice_no, r.status, r.created_at,
         case when r.status = 'ditolak' then r.reviewer_note else null end
  from public.customer_purchase_link_requests r
  where r.user_id = auth.uid()
  order by r.created_at desc limit 20
$$;

-- 15. Perkembangan teknisi dan penyelesaian klaim hanya lewat fungsi khusus ini.
create or replace function public.staff_update_claim_progress(
  p_ticket uuid, p_status public.ticket_status, p_note text,
  p_eta date default null, p_resolution text default null, p_test_result text default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_t public.service_tickets%rowtype;
begin
  select * into v_t from public.service_tickets where id = p_ticket for update;
  if not found or v_t.ticket_type <> 'klaim_garansi' then raise exception 'claim_not_found'; end if;
  perform public.assert_access(v_t.branch_id, array['super_admin','branch_admin','technician']::public.app_role[]);
  if v_t.unit_handed_over_at is null then raise exception 'unit_not_handed_over'; end if;
  if p_status not in ('pemeriksaan_lanjutan','menunggu_spare_part','sedang_diperbaiki','pengujian_hasil','siap_diambil','selesai','ditolak','dibatalkan') then
    raise exception 'invalid_claim_progress_status';
  end if;
  if p_status in ('menunggu_spare_part','sedang_diperbaiki','pengujian_hasil','siap_diambil','selesai') and v_t.diagnosis_summary is null then
    raise exception 'diagnosis_required';
  end if;
  if p_status in ('menunggu_spare_part','sedang_diperbaiki','pengujian_hasil')
     and v_t.warranty_coverage = 'tidak_ditanggung' and coalesce(v_t.customer_approval,'') <> 'setuju' then
    raise exception 'customer_approval_required';
  end if;
  if p_status in ('menunggu_spare_part','sedang_diperbaiki','pengujian_hasil','siap_diambil','selesai')
     and v_t.warranty_coverage = 'perlu_pemeriksaan_lanjutan' then
    raise exception 'coverage_not_decided';
  end if;
  if p_status = 'siap_diambil' and coalesce(v_t.customer_approval,'') <> 'menolak'
     and length(btrim(coalesce(p_test_result,''))) < 5 and v_t.repair_test_result is null then
    raise exception 'test_result_required';
  end if;
  if p_status = 'selesai' and v_t.status <> 'siap_diambil' then
    raise exception 'unit_not_ready_for_pickup';
  end if;
  if p_status in ('selesai','ditolak','dibatalkan') and length(btrim(coalesce(p_resolution,''))) < 5 and v_t.resolution is null then
    raise exception 'resolution_required';
  end if;
  update public.service_tickets set status = p_status,
    eta = coalesce(p_eta, eta),
    resolution = coalesce(nullif(btrim(coalesce(p_resolution,'')),''), resolution),
    repair_test_result = coalesce(nullif(btrim(coalesce(p_test_result,'')),''), repair_test_result),
    unit_picked_up_at = case when p_status = 'selesai' then now() else unit_picked_up_at end
  where id = p_ticket;
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (p_ticket, 'status', p_status, coalesce(nullif(btrim(coalesce(p_note,'')),''), 'Status klaim diperbarui.'), auth.uid());
end $$;

-- 16. Cegah perubahan status klaim melalui RPC tiket umum agar verifikasi/penerimaan fisik tidak terlewati.
create or replace function public.update_ticket(p_ticket uuid, p_status public.ticket_status, p_note text, p_kind text,
  p_assigned uuid, p_eta date, p_resolution text, p_tech_notes text) returns void
language plpgsql security definer set search_path = public as $$
declare v_t public.service_tickets%rowtype; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v_t from public.service_tickets where id = p_ticket for update;
  if not found then raise exception 'ticket_not_found'; end if;
  perform public.assert_access(v_t.branch_id, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if v_t.ticket_type = 'klaim_garansi' then raise exception 'use_claim_workflow'; end if;
  if p_status in ('selesai', 'ditolak') and (p_resolution is null or length(btrim(p_resolution)) < 3) and v_t.resolution is null then
    raise exception 'resolution_required';
  end if;
  update public.service_tickets set status = coalesce(p_status, status), assigned_to = coalesce(p_assigned, assigned_to),
    eta = coalesce(p_eta, eta), resolution = coalesce(nullif(btrim(coalesce(p_resolution, '')), ''), resolution),
    technician_notes = coalesce(nullif(btrim(coalesce(p_tech_notes, '')), ''), technician_notes) where id = p_ticket;
  if p_status is not null and p_status <> v_t.status then
    insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
    values (p_ticket, 'status', p_status, coalesce(v_note, 'Status diubah'), auth.uid());
    perform public.log_audit(v_t.branch_id, 'ticket.status', 'service_tickets', p_ticket, jsonb_build_object('from', v_t.status, 'to', p_status));
  elsif v_note is not null then
    insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
    values (p_ticket, coalesce(nullif(p_kind, ''), 'catatan'), null, v_note, auth.uid());
  end if;
end $$;

-- 17. Petugas dapat membaca checklist intake hanya pada cabang yang boleh diakses.
drop policy if exists service_claim_intake_staff_sel on public.service_claim_intake;
create policy service_claim_intake_staff_sel on public.service_claim_intake
for select to authenticated using (
  exists (select 1 from public.service_tickets t
    where t.id = ticket_id and public.can_access_branch(t.branch_id)
      and public.has_role(array['super_admin','branch_admin','service_staff','technician']::public.app_role[]))
);
grant select on public.service_claim_intake to authenticated;

revoke all on function public.customer_purchase_link_status() from public, anon;
revoke all on function public.staff_update_claim_progress(uuid,public.ticket_status,text,date,text,text) from public, anon;
grant execute on function public.customer_purchase_link_status() to authenticated;
grant execute on function public.staff_update_claim_progress(uuid,public.ticket_status,text,date,text,text) to authenticated;

-- 18. Customer dapat membatalkan pengajuan yang belum menyerahkan unit ke toko.
create or replace function public.customer_cancel_warranty_claim(p_ticket uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (
    select 1 from public.service_tickets t
    join public.customer_accounts ca on ca.customer_id = t.customer_id
    where t.id = p_ticket and ca.user_id = auth.uid()
      and t.ticket_type = 'klaim_garansi'
      and t.status in ('menunggu_unit_diserahkan','menunggu_kelengkapan_data')
      and t.unit_handed_over_at is null
  ) then raise exception 'claim_cannot_be_cancelled'; end if;
  update public.service_tickets set status = 'dibatalkan' where id = p_ticket;
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (p_ticket, 'status', 'dibatalkan', 'Customer membatalkan pengajuan sebelum unit diserahkan ke toko.', null);
end $$;
revoke all on function public.customer_cancel_warranty_claim(uuid) from public, anon;
grant execute on function public.customer_cancel_warranty_claim(uuid) to authenticated;

-- 19. CS dapat menolak klaim pada tahap administrasi jika transaksi/identitas/unit tidak valid.
create or replace function public.staff_reject_claim_intake(p_ticket uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_t public.service_tickets%rowtype; v_reason text;
begin
  select * into v_t from public.service_tickets where id = p_ticket for update;
  if not found or v_t.ticket_type <> 'klaim_garansi' then raise exception 'claim_not_found'; end if;
  perform public.assert_access(v_t.branch_id, array['super_admin','branch_admin','service_staff']::public.app_role[]);
  if v_t.status in ('selesai','ditolak','dibatalkan') then raise exception 'claim_already_closed'; end if;
  if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'rejection_reason_required'; end if;
  v_reason := btrim(p_reason);
  if v_t.unit_handed_over_at is not null then v_reason := v_reason || ' Unit yang telah diserahkan dapat diambil kembali di toko.'; end if;
  update public.service_tickets set status = 'ditolak', resolution = v_reason where id = p_ticket;
  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (p_ticket, 'status', 'ditolak', 'Klaim ditolak pada tahap verifikasi Customer Service: ' || v_reason, auth.uid());
end $$;
revoke all on function public.staff_reject_claim_intake(uuid,text) from public, anon;
grant execute on function public.staff_reject_claim_intake(uuid,text) to authenticated;
