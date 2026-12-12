-- INV-1: Perapian peran & hak akses (Revisi Inventory, Pengadaan, Role).
-- Jalankan di Supabase -> SQL Editor SETELAH seluruh skrip lama (LANGKAH-1..4, PERBAIKAN, revisi/, servis/) berhasil.
-- Aman diulang. TIDAK menghapus akun, profil, riwayat, atau nilai enum.
--
-- Yang dilakukan:
--  1. Akun lama 'inventory_staff' dipetakan ke 'sales' (hak paling kecil) dan DITANDAI untuk ditinjau administrator.
--  2. Akun 'hr' TIDAK diberi akses baru; dibiarkan tanpa akses dan ditandai untuk penyesuaian administrator.
--  3. Nilai enum 'inventory_staff' dan 'hr' tetap ada di database (PostgreSQL tidak punya DROP VALUE tanpa
--     membuat ulang tipe, yang berisiko merusak kebijakan RLS/fungsi). Penugasan baru ke dua nilai itu DIBLOKIR trigger.
--  4. Semua fungsi & kebijakan RLS yang menyebut 'inventory_staff'/'hr' disesuaikan, lalu diperiksa otomatis di akhir skrip.

-- ===== 1. Penanda akun yang perlu ditinjau =====
create table if not exists role_migration_flags (
  user_id uuid primary key references profiles(id) on delete cascade,
  old_role text not null,
  new_role text,
  status text not null default 'perlu_ditinjau' check (status in ('perlu_ditinjau', 'perlu_penyesuaian', 'selesai')),
  note text,
  created_at timestamptz not null default now(),
  reviewed_by uuid references profiles(id),
  reviewed_at timestamptz
);
alter table role_migration_flags enable row level security;
drop policy if exists role_flags_sel on role_migration_flags;
create policy role_flags_sel on role_migration_flags for select to authenticated using (is_super());
-- Tanpa kebijakan tulis: perubahan hanya lewat service role / fungsi di bawah.

insert into role_migration_flags(user_id, old_role, new_role, status, note)
select p.id, p.role::text,
       case when p.role::text = 'inventory_staff' then 'sales' end,
       case when p.role::text = 'inventory_staff' then 'perlu_ditinjau' else 'perlu_penyesuaian' end,
       case when p.role::text = 'inventory_staff'
            then 'Dipetakan otomatis ke Sales Toko (hak paling kecil). Ubah ke Admin/PIC Cabang bila tugas sebenarnya memverifikasi dan menyetujui.'
            else 'Peran HR dihapus dari sistem. Akun tidak diberi akses baru; administrator perlu menentukan peran pengganti atau menonaktifkan akun.' end
  from profiles p
 where p.role::text in ('inventory_staff', 'hr')
on conflict (user_id) do nothing;

insert into audit_logs(actor_id, branch_id, action, entity, entity_id, detail)
select null, p.default_branch_id,
       case when p.role::text = 'inventory_staff' then 'role.migrate' else 'role.flag' end,
       'profiles', p.id,
       jsonb_build_object('from', p.role::text, 'to', case when p.role::text = 'inventory_staff' then 'sales' else p.role::text end,
                          'note', 'INV-1: perapian peran')
  from profiles p
 where p.role::text in ('inventory_staff', 'hr');

update profiles set role = 'sales' where role::text = 'inventory_staff';

-- ===== 2. Blokir penugasan baru ke peran yang sudah dihapus =====
create or replace function profiles_guard_role() returns trigger
language plpgsql as $$
begin
  if new.role::text in ('inventory_staff', 'hr') and (tg_op = 'INSERT' or old.role is distinct from new.role) then
    raise exception 'role_deprecated' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists trg_profiles_guard_role on profiles;
create trigger trg_profiles_guard_role before insert or update of role on profiles
  for each row execute function profiles_guard_role();

-- ===== 3. Peran operasional resmi (menggantikan "bukan hr") =====
create or replace function ops_role() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth_role()::text in ('super_admin', 'branch_admin', 'sales', 'service_staff', 'technician', 'finance'), false)
$$;

-- Data referensi hanya untuk staf resmi (akun hr/lama tidak membaca apa pun).
drop policy if exists categories_sel on categories;
create policy categories_sel on categories for select to authenticated using (ops_role());
drop policy if exists products_sel on products;
create policy products_sel on products for select to authenticated using (ops_role());
drop policy if exists settings_sel on app_settings;
create policy settings_sel on app_settings for select to authenticated using (ops_role());

-- Master produk/kategori: hanya Admin/PIC Cabang dan Super Admin (Sales tidak mengubah master atau harga).
drop policy if exists categories_w on categories;
create policy categories_w on categories for all to authenticated
  using (has_role(array['super_admin', 'branch_admin']::app_role[]))
  with check (has_role(array['super_admin', 'branch_admin']::app_role[]));
drop policy if exists products_w on products;
create policy products_w on products for all to authenticated
  using (has_role(array['super_admin', 'branch_admin']::app_role[]))
  with check (has_role(array['super_admin', 'branch_admin']::app_role[]));
-- Catatan pemeriksaan unit: Sales (periksa barang), PIC, Super Admin, dan Customer Service.
drop policy if exists inspections_w on unit_inspections;
create policy inspections_w on unit_inspections for insert to authenticated
  with check (has_role(array['super_admin', 'branch_admin', 'sales', 'service_staff']::app_role[])
              and exists (select 1 from inventory_units u where u.id = unit_id));

-- ===== 4. Ganti 'inventory_staff' pada fungsi lama =====
-- Opname (hitung fisik) boleh dikerjakan Sales; semua fungsi stok lain (penerimaan langsung, penyesuaian,
-- status/nomor seri unit, transfer, pengeluaran) menjadi khusus Admin/PIC dan Super Admin.
do $$
declare r record; v_new text;
begin
  for r in
    select s.oid, s.proname, s.def
      from (select p.oid, p.proname, pg_get_functiondef(p.oid) as def
              from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.prokind = 'f') s
     where s.def like '%inventory_staff%' and s.proname <> 'profiles_guard_role'
  loop
    if r.proname in ('opname_create', 'opname_save', 'opname_cancel') then
      v_new := replace(r.def, '''inventory_staff''', '''sales''');
    else
      v_new := replace(r.def, ',''inventory_staff''', '');
    end if;
    execute v_new;
    raise notice 'Fungsi % disesuaikan', r.proname;
  end loop;
end $$;

-- Pengeluaran stok langsung tidak lagi dapat dipanggil dari aplikasi: harus lewat pengajuan + persetujuan (INV-3).
-- (Dipanggil dari dalam fungsi security definer, sehingga tetap berfungsi.)
revoke execute on function issue_stock(uuid, uuid, uuid, int, text, date, text) from authenticated;

-- ===== 5. Pemeriksaan otomatis: tidak boleh ada sisa referensi peran lama =====
do $$
declare v_fn text; v_pol text;
begin
  select string_agg(s.proname, ', ') into v_fn
    from (select p.proname, pg_get_functiondef(p.oid) as def
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f') s
   where s.proname <> 'profiles_guard_role' and (s.def like '%''inventory_staff''%' or s.def like '%''hr''%');
  select string_agg(policyname || ' pada ' || tablename, ', ') into v_pol
    from pg_policies
   where schemaname = 'public'
     and (coalesce(qual, '') like '%inventory_staff%' or coalesce(with_check, '') like '%inventory_staff%'
          or coalesce(qual, '') like '%''hr''%' or coalesce(with_check, '') like '%''hr''%');
  if v_fn is not null or v_pol is not null then
    raise exception 'Masih ada referensi peran lama. Fungsi: %; Kebijakan: %', coalesce(v_fn, '-'), coalesce(v_pol, '-');
  end if;
end $$;

-- Hasil: akun yang perlu ditinjau administrator.
select f.old_role, f.new_role, f.status, p.full_name, f.note from role_migration_flags f join profiles p on p.id = f.user_id order by f.created_at;
