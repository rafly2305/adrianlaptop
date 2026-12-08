-- Migration tambahan: pengaduan langsung dari Customer Portal.
-- Jalankan setelah REVISI-1_status-menunggu-teknisi.sql,
-- REVISI-akun-customer.sql, dan REVISI-3B_alur-klaim-garansi.sql.
-- Aman dijalankan ulang: hanya mengganti fungsi RPC, tidak menghapus data.

create or replace function public.customer_create_complaint(
  p_brand text,
  p_model text,
  p_category text,
  p_description text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer_id uuid;
  v_branch_id uuid;
  v_branch_code text;
  v_data_origin public.data_origin;
  v_ticket_id uuid;
  v_ticket_no text;
  v_day text;
  v_description text;
  v_category text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select ca.customer_id
    into v_customer_id
  from public.customer_accounts ca
  where ca.user_id = auth.uid();

  if v_customer_id is null then
    raise exception 'customer_account_not_found';
  end if;

  select b.id, b.code, b.data_origin
    into v_branch_id, v_branch_code, v_data_origin
  from public.branches b
  where b.code = 'CDL' and b.active = true
  limit 1;

  if v_branch_id is null then
    raise exception 'cidodol_branch_not_found';
  end if;

  v_category := nullif(btrim(coalesce(p_category, '')), '');
  if v_category is null or v_category not in (
    'Kerusakan laptop',
    'Kendala garansi',
    'Kendala pelayanan',
    'Konsultasi teknis',
    'Lainnya'
  ) then
    raise exception 'invalid_complaint_category';
  end if;

  if length(btrim(coalesce(p_brand, ''))) < 2
     or length(btrim(coalesce(p_model, ''))) < 2
     or length(btrim(coalesce(p_description, ''))) < 10 then
    raise exception 'invalid_complaint';
  end if;

  -- Akun customer hanya boleh mengirim tiket untuk cabang Cidodol.
  update public.customers
  set branch_id = v_branch_id
  where id = v_customer_id and branch_id is null;

  if not exists (
    select 1 from public.customers c
    where c.id = v_customer_id and c.branch_id = v_branch_id
  ) then
    raise exception 'customer_branch_mismatch';
  end if;

  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_ticket_no := 'TKT-' || v_day || '-' || v_branch_code || '-' ||
    lpad(public.next_number('TKT-' || v_branch_code || '-' || v_day)::text, 4, '0');

  v_description :=
    'Merek laptop: ' || left(btrim(p_brand), 80) || E'\n' ||
    'Model laptop: ' || left(btrim(p_model), 120) || E'\n\n' ||
    btrim(p_description);

  insert into public.service_tickets (
    ticket_no, branch_id, customer_id, category, description,
    status, received_at, warranty_state, created_by, data_origin, ticket_type
  ) values (
    v_ticket_no, v_branch_id, v_customer_id, v_category, v_description,
    'menunggu_teknisi'::public.ticket_status, public.today_wib(),
    'belum_diverifikasi', null, v_data_origin, 'keluhan'
  )
  returning id into v_ticket_id;

  insert into public.service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (
    v_ticket_id,
    'status',
    'menunggu_teknisi'::public.ticket_status,
    'Pengaduan diterima melalui portal customer. Menunggu tindak lanjut Customer Service.',
    null
  );

  return v_ticket_id;
end;
$$;

revoke all on function public.customer_create_complaint(text, text, text, text) from public, anon;
grant execute on function public.customer_create_complaint(text, text, text, text) to authenticated;
