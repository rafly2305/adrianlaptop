-- PERBAIKAN WARRANTY ADRIAN LAPTOP STORE
-- Jalankan satu kali di Supabase SQL Editor pada project production.
-- Kebijakan toko: seluruh laptop mendapatkan garansi toko standar 1 bulan.

begin;

insert into public.app_settings(key, value)
values ('store_warranty_months', '1'::jsonb)
on conflict (key) do update
set value = excluded.value;

create or replace function create_sale(p_branch uuid, p_customer jsonb, p_items jsonb, p_method text, p_paid numeric, p_notes text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_b branches%rowtype; v_role app_role := auth_role();
  v_sale uuid; v_cust uuid; v_item jsonb; v_p products%rowtype; v_u inventory_units%rowtype;
  v_qty int; v_price numeric; v_disc numeric; v_line numeric;
  v_sub numeric := 0; v_dsc numeric := 0; v_total numeric; v_paid numeric;
  v_maxpct numeric; v_methods jsonb; v_bal int; v_months int; v_defm int; v_inv text; v_day text;
  v_phone text;
begin
  perform assert_access(p_branch, array['super_admin','branch_admin','sales']::app_role[]);
  select * into v_b from branches where id = p_branch and active;
  if not found then raise exception 'branch_not_found'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'empty_cart'; end if;

  select coalesce((value #>> '{}')::numeric, 0) into v_maxpct from app_settings where key = 'max_discount_percent';
  v_maxpct := coalesce(v_maxpct, 0);
  select value into v_methods from app_settings where key = 'payment_methods';
  if p_method is not null and v_methods is not null and jsonb_typeof(v_methods) = 'array' and not (v_methods ? p_method) then
    raise exception 'invalid_payment_method';
  end if;
  if coalesce(p_paid, 1) > 0 and p_method is null then raise exception 'payment_method_required'; end if;

  v_day := to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD');
  v_inv := 'INV-' || v_day || '-' || v_b.code || '-' || lpad(next_number('INV-' || v_b.code || '-' || v_day)::text, 4, '0');

  if nullif(btrim(coalesce(p_customer ->> 'name', '')), '') is not null then
    v_phone := nullif(btrim(coalesce(p_customer ->> 'phone', '')), '');
    if v_phone is not null then
      select id into v_cust from customers where branch_id = p_branch and phone = v_phone limit 1;
    end if;
    if v_cust is null then
      insert into customers(branch_id, name, phone, address, data_origin)
      values (p_branch, btrim(p_customer ->> 'name'), v_phone, nullif(btrim(coalesce(p_customer ->> 'address', '')), ''), v_b.data_origin)
      returning id into v_cust;
    end if;
  end if;

  insert into sales(invoice_no, branch_id, customer_id, cashier_id, payment_method, notes, data_origin)
  values (v_inv, p_branch, v_cust, auth.uid(), p_method, nullif(btrim(coalesce(p_notes, '')), ''), v_b.data_origin)
  returning id into v_sale;

  select coalesce((value #>> '{}')::int, 1) into v_defm from app_settings where key = 'store_warranty_months';
  v_defm := coalesce(v_defm, 1); -- Kebijakan standar toko: 1 bulan jika pengaturan belum tersedia.

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_p from products where id = (v_item ->> 'product_id')::uuid and not archived;
    if not found then raise exception 'product_not_found'; end if;
    v_qty := coalesce((v_item ->> 'qty')::int, 1);
    v_price := (v_item ->> 'unit_price')::numeric;
    v_disc := coalesce((v_item ->> 'discount')::numeric, 0);
    if v_qty <= 0 or v_price is null or v_price < 0 or v_disc < 0 or v_disc > v_price * v_qty then raise exception 'invalid_item'; end if;
    if v_role not in ('super_admin', 'branch_admin') and v_disc > v_price * v_qty * v_maxpct / 100 then
      raise exception 'discount_over_limit';
    end if;
    v_line := v_price * v_qty - v_disc;

    if v_p.tracking = 'serialized' then
      if v_qty <> 1 then raise exception 'serialized_qty_must_be_1'; end if;
      select * into v_u from inventory_units where id = (v_item ->> 'unit_id')::uuid and product_id = v_p.id for update;
      if not found or v_u.branch_id <> p_branch or v_u.status <> 'available' or v_u.archived then
        raise exception 'unit_unavailable';
      end if;
      update inventory_units set status = 'sold' where id = v_u.id;
      insert into sale_items(sale_id, product_id, unit_id, qty, unit_price, discount, line_total)
      values (v_sale, v_p.id, v_u.id, 1, v_price, v_disc, v_line);
      insert into stock_movements(branch_id, product_id, unit_id, type, qty, ref_type, ref_id, reason, actor_id, data_origin)
      values (p_branch, v_p.id, v_u.id, 'sale', -1, 'sale', v_sale, v_inv, auth.uid(), v_b.data_origin);
      v_months := v_defm; -- Kebijakan toko berlaku sama untuk seluruh laptop; abaikan override per unit.
      if v_months is not null and v_months > 0 then
        insert into warranties(unit_id, sale_id, kind, start_date, end_date, verified, data_origin)
        values (v_u.id, v_sale, 'toko', today_wib(), (today_wib() + make_interval(months => v_months))::date,
                true, v_b.data_origin); -- Durasi berasal dari kebijakan standar toko yang sudah ditetapkan.
      end if;
    else
      select qty into v_bal from inventory_balances where product_id = v_p.id and branch_id = p_branch for update;
      if v_bal is null or v_bal < v_qty then raise exception 'insufficient_stock'; end if;
      update inventory_balances set qty = qty - v_qty where product_id = v_p.id and branch_id = p_branch;
      insert into sale_items(sale_id, product_id, qty, unit_price, discount, line_total)
      values (v_sale, v_p.id, v_qty, v_price, v_disc, v_line);
      insert into stock_movements(branch_id, product_id, type, qty, ref_type, ref_id, reason, actor_id, data_origin)
      values (p_branch, v_p.id, 'sale', -v_qty, 'sale', v_sale, v_inv, auth.uid(), v_b.data_origin);
    end if;
    v_sub := v_sub + v_price * v_qty;
    v_dsc := v_dsc + v_disc;
  end loop;

  v_total := v_sub - v_dsc;
  v_paid := least(coalesce(p_paid, v_total), v_total);
  update sales set subtotal = v_sub, discount = v_dsc, total = v_total,
    payment_status = case when v_paid >= v_total then 'paid' when v_paid > 0 then 'partial' else 'unpaid' end::payment_status
  where id = v_sale;
  if v_paid > 0 then
    insert into payments(sale_id, method, amount, data_origin) values (v_sale, p_method, v_paid, v_b.data_origin);
  end if;
  perform log_audit(p_branch, 'sale.create', 'sales', v_sale, jsonb_build_object('invoice', v_inv, 'total', v_total));
  return v_sale;
end $$;


commit;
