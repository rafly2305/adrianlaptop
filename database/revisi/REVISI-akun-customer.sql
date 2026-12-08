-- Revisi KP: akun customer mandiri + pemantauan tiket keluhan.
-- Jalankan SATU KALI di Supabase SQL Editor pada project Adrian Laptop Store yang sudah berjalan.

-- Jalankan REVISI-1_status-menunggu-teknisi.sql terlebih dahulu, lalu file ini.

-- 2. Hubungkan satu akun Auth dengan satu data customer.
create table if not exists customer_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  customer_id uuid not null unique references customers(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table customer_accounts enable row level security;
revoke all on public.customer_accounts from anon, authenticated;
grant select on public.customer_accounts to authenticated;

-- 3. Saat registrasi Auth berhasil dibuat, siapkan data customer otomatis.
-- Data cabang dibiarkan NULL karena customer bukan akun operasional cabang.
create or replace function public.handle_new_customer_account()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_name text;
  v_phone text;
  v_customer_id uuid;
begin
  -- Hanya pendaftaran melalui halaman customer yang membuat relasi ini.
  if coalesce(new.raw_user_meta_data ->> 'account_type', '') <> 'customer' then
    return new;
  end if;
  v_name := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), '');
  v_phone := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'phone', '')), '');
  if v_name is null then
    v_name := split_part(new.email, '@', 1);
  end if;

  insert into public.customers(branch_id, name, phone, address, data_origin)
  values (null, left(v_name, 120), left(v_phone, 30), null, 'real')
  returning id into v_customer_id;

  insert into public.customer_accounts(user_id, customer_id)
  values (new.id, v_customer_id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_customer on auth.users;
create trigger on_auth_user_created_customer
after insert on auth.users
for each row execute procedure public.handle_new_customer_account();

-- 4. Customer hanya dapat membaca akun dan identitas miliknya sendiri.
drop policy if exists customer_accounts_sel_self on customer_accounts;
create policy customer_accounts_sel_self on customer_accounts
for select to authenticated using (user_id = auth.uid());

drop policy if exists customers_sel_self on customers;
create policy customers_sel_self on customers
for select to authenticated using (
  exists (
    select 1 from customer_accounts ca
    where ca.customer_id = customers.id and ca.user_id = auth.uid()
  )
);

-- 5. Data tiket customer disajikan melalui RPC yang hanya mengembalikan kolom publik.
-- Customer tidak diberi SELECT langsung ke service_tickets karena tabel ini juga memuat catatan teknisi internal.
drop policy if exists tickets_customer_sel on service_tickets;

create or replace function customer_ticket_list()
returns table(id uuid, ticket_no text, category text, description text, status ticket_status,
              received_at date, eta date, warranty_state text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select t.id, t.ticket_no, t.category, t.description, t.status, t.received_at, t.eta, t.warranty_state, t.created_at
  from service_tickets t
  join customer_accounts ca on ca.customer_id = t.customer_id
  where ca.user_id = auth.uid()
  order by t.created_at desc
$$;

create or replace function customer_ticket_detail(p_ticket uuid)
returns table(id uuid, ticket_no text, category text, description text, status ticket_status,
              received_at date, eta date, warranty_state text, resolution text)
language sql stable security definer set search_path = public as $$
  select t.id, t.ticket_no, t.category, t.description, t.status, t.received_at, t.eta, t.warranty_state, t.resolution
  from service_tickets t
  join customer_accounts ca on ca.customer_id = t.customer_id
  where ca.user_id = auth.uid() and t.id = p_ticket
$$;

create or replace function customer_ticket_history(p_ticket uuid)
returns table(id uuid, kind text, status ticket_status, note text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select h.id, h.kind, h.status, h.note, h.created_at
  from service_ticket_history h
  join service_tickets t on t.id = h.ticket_id
  join customer_accounts ca on ca.customer_id = t.customer_id
  where ca.user_id = auth.uid() and t.id = p_ticket and h.kind in ('status', 'komunikasi')
  order by h.created_at desc
$$;

revoke all on function customer_ticket_list() from public, anon;
revoke all on function customer_ticket_detail(uuid) from public, anon;
revoke all on function customer_ticket_history(uuid) from public, anon;
grant execute on function customer_ticket_list(), customer_ticket_detail(uuid), customer_ticket_history(uuid) to authenticated;

-- 6. Tiket baru tanpa teknisi langsung berstatus menunggu_teknisi.
create or replace function create_ticket(p_branch uuid, p_customer jsonb, p_unit uuid, p_sale uuid, p_category text,
                              p_desc text, p_eta date, p_assigned uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_b branches%rowtype; v_id uuid; v_cust uuid; v_day text; v_no text; v_state text; v_phone text;
  v_u inventory_units%rowtype; v_status ticket_status;
begin
  perform assert_access(p_branch, array['super_admin','branch_admin','service_staff','sales']::app_role[]);
  select * into v_b from branches where id = p_branch and active;
  if not found then raise exception 'branch_not_found'; end if;
  if p_desc is null or length(btrim(p_desc)) < 3 or p_category is null or length(btrim(p_category)) < 2 then
    raise exception 'invalid_ticket';
  end if;
  if p_unit is not null then
    select * into v_u from inventory_units where id = p_unit;
    if not found or not can_access_branch(v_u.branch_id) then raise exception 'unit_not_found'; end if;
    v_state := unit_warranty_state(p_unit);
  else
    v_state := 'tidak_ada';
  end if;
  if nullif(btrim(coalesce(p_customer ->> 'name', '')), '') is not null then
    v_phone := nullif(btrim(coalesce(p_customer ->> 'phone', '')), '');
    if v_phone is not null then
      select id into v_cust from customers where branch_id = p_branch and phone = v_phone limit 1;
    end if;
    if v_cust is null then
      insert into customers(branch_id, name, phone, address, data_origin)
      values (p_branch, btrim(p_customer ->> 'name'), v_phone,
        nullif(btrim(coalesce(p_customer ->> 'address', '')), ''), v_b.data_origin)
      returning id into v_cust;
    end if;
  end if;
  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_no := 'TKT-' || v_day || '-' || v_b.code || '-' || lpad(next_number('TKT-' || v_b.code || '-' || v_day)::text, 4, '0');
  v_status := case when p_assigned is null then 'menunggu_teknisi'::ticket_status else 'baru'::ticket_status end;
  insert into service_tickets(ticket_no, branch_id, customer_id, unit_id, sale_id, category, description,
    status, assigned_to, received_at, eta, warranty_state, created_by, data_origin)
  values (v_no, p_branch, v_cust, p_unit, p_sale, btrim(p_category), btrim(p_desc), v_status,
    p_assigned, today_wib(), p_eta, v_state, auth.uid(), v_b.data_origin)
  returning id into v_id;
  insert into service_ticket_history(ticket_id, kind, status, note, actor_id)
  values (v_id, 'status', v_status,
    case when p_assigned is null then 'Keluhan diterima. Menunggu penugasan teknisi.' else 'Tiket dibuat.' end,
    auth.uid());
  perform log_audit(p_branch, 'ticket.create', 'service_tickets', v_id, jsonb_build_object('no', v_no));
  return v_id;
end $$;

-- 7. Customer dapat menghubungkan tiket yang dibuat CS sebelum customer mendaftar.
-- Verifikasi memakai nomor tiket dan nomor telepon yang dicatat CS.
create or replace function claim_customer_ticket(p_ticket_no text, p_phone text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer uuid;
  v_ticket uuid;
  v_old_customer uuid;
  v_branch uuid;
  v_saved_phone text;
  v_account_phone text;
  v_input_phone text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select ca.customer_id, c.phone into v_customer, v_account_phone
  from customer_accounts ca join customers c on c.id = ca.customer_id
  where ca.user_id = auth.uid();
  if v_customer is null then raise exception 'customer_account_not_found'; end if;
  v_input_phone := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(v_input_phone) < 8 then raise exception 'invalid_phone'; end if;

  select t.id, t.customer_id, t.branch_id, c.phone
    into v_ticket, v_old_customer, v_branch, v_saved_phone
  from service_tickets t
  join customers c on c.id = t.customer_id
  where upper(t.ticket_no) = upper(btrim(coalesce(p_ticket_no, '')))
  limit 1;
  if v_ticket is null then raise exception 'ticket_not_found'; end if;
  if regexp_replace(coalesce(v_saved_phone, ''), '\D', '', 'g') <> v_input_phone
     or regexp_replace(coalesce(v_account_phone, ''), '\D', '', 'g') <> v_input_phone then
    raise exception 'ticket_verification_failed';
  end if;
  if exists (select 1 from customer_accounts ca where ca.customer_id = v_old_customer and ca.user_id <> auth.uid()) then
    raise exception 'ticket_already_claimed';
  end if;

  update service_tickets set customer_id = v_customer where id = v_ticket;
  update customers set branch_id = v_branch where id = v_customer and branch_id is null;
  insert into service_ticket_history(ticket_id, kind, note, actor_id)
  values (v_ticket, 'komunikasi', 'Customer telah menghubungkan tiket ini dengan akun portal customer.', null);
  return v_ticket;
end;
$$;
revoke all on function claim_customer_ticket(text, text) from public, anon;
grant execute on function claim_customer_ticket(text, text) to authenticated;

grant execute on function create_ticket(uuid, jsonb, uuid, uuid, text, text, date, uuid) to authenticated;

-- Catatan: customer hanya diberi SELECT atas tiket/riwayat miliknya.
-- Perubahan status dan catatan tetap dilakukan petugas melalui alur aplikasi yang sudah ada.
