-- SERVIS-2: tabel, kolom, aturan akses (RLS), bucket foto, tabel transisi status.
-- Hanya MENAMBAH. Tidak ada DROP TABLE / DELETE data. Aman diulang.
-- Jalankan setelah SERVIS-1 sukses.

-- ============ A. Kolom tambahan service_tickets ============
alter table public.service_tickets
  add column if not exists intake_channel text check (intake_channel in ('online','walk_in')),
  add column if not exists device_origin text check (device_origin in ('adrian','toko_lain','pribadi')),
  add column if not exists device_brand text,
  add column if not exists device_model text,
  add column if not exists device_serial text,
  add column if not exists warranty_recommendation text check (warranty_recommendation in ('ditanggung','tidak_ditanggung','perlu_pemeriksaan_lanjutan')),
  add column if not exists warranty_decision text check (warranty_decision in ('menunggu_verifikasi','ditanggung','tidak_ditanggung')),
  add column if not exists warranty_decision_by uuid,
  add column if not exists warranty_decision_at timestamptz,
  add column if not exists warranty_decision_reason text,
  add column if not exists converted_from text;

-- Data lama: keputusan garansi mengikuti kolom cakupan yang sudah ada (tanpa mengubahnya).
update public.service_tickets set warranty_decision = warranty_coverage
 where warranty_decision is null and warranty_coverage in ('ditanggung','tidak_ditanggung');
update public.service_tickets set intake_channel = 'online'
 where intake_channel is null and ticket_type = 'klaim_garansi' and created_by is null;
-- Salinan identitas perangkat dari unit untuk tiket lama (dipakai teknisi tanpa membaca tabel unit).
update public.service_tickets t set device_origin = 'adrian',
       device_brand = p.brand, device_model = p.model, device_serial = u.serial_number
  from public.inventory_units u join public.products p on p.id = u.product_id
 where t.unit_id = u.id and t.device_origin is null;

-- Jenis catatan riwayat diperluas (nilai lama tetap valid).
do $$ declare c text; begin
  select conname into c from pg_constraint
   where conrelid = 'public.service_ticket_history'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind%';
  if c is not null then execute format('alter table public.service_ticket_history drop constraint %I', c); end if;
  alter table public.service_ticket_history add constraint service_ticket_history_kind_check
    check (kind in ('status','tindakan','komunikasi','catatan','penerimaan','diagnosis','estimasi','persetujuan','garansi','konversi','qc','pembayaran','serah_terima'));
end $$;

-- ============ B. Tabel baru ============
create table if not exists public.service_unit_receipts (
  ticket_id uuid primary key references public.service_tickets(id),
  received_at timestamptz not null default now(),
  received_by uuid, received_by_name text,
  physical_check jsonb not null default '{}'::jsonb,
  condition_notes text not null,
  accessories jsonb not null default '[]'::jsonb,
  photos jsonb not null default '[]'::jsonb,
  notes text,
  created_at timestamptz not null default now()
);
create table if not exists public.service_diagnoses (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.service_tickets(id),
  seq int not null, is_additional boolean not null default false,
  complaint text, inspection_result text not null, est_days int check (est_days is null or est_days between 0 and 365),
  recommendation text, customer_summary text, notes text,
  photos jsonb not null default '[]'::jsonb,
  created_by uuid, created_at timestamptz not null default now(),
  unique (ticket_id, seq)
);
create table if not exists public.service_diagnosis_items (
  id uuid primary key default gen_random_uuid(),
  diagnosis_id uuid not null references public.service_diagnoses(id),
  damage text not null, cause text, component text, recommendation text
);
create table if not exists public.service_estimates (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.service_tickets(id),
  version int not null,
  kind text not null check (kind in ('awal','tambahan')),
  status text not null check (status in ('siap_dikirim','terkirim','disetujui','ditolak','digantikan')),
  diagnosis_id uuid references public.service_diagnoses(id),
  est_days int check (est_days is null or est_days between 0 and 365),
  total numeric(14,2) not null default 0 check (total >= 0),
  tech_note text,            -- INTERNAL: tidak pernah dikirim ke portal
  customer_note text,
  created_by uuid, created_at timestamptz not null default now(),
  sent_by uuid, sent_at timestamptz, decided_at timestamptz,
  unique (ticket_id, version)
);
create table if not exists public.service_estimate_items (
  id uuid primary key default gen_random_uuid(),
  estimate_id uuid not null references public.service_estimates(id),
  kind text not null check (kind in ('jasa','sparepart')),
  description text not null,
  product_id uuid references public.products(id),
  qty numeric(10,2) not null check (qty > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  subtotal numeric(14,2) generated always as (round(qty * unit_price, 2)) stored
);
create table if not exists public.service_estimate_decisions (
  id uuid primary key default gen_random_uuid(),
  estimate_id uuid not null unique references public.service_estimates(id),   -- satu keputusan per estimasi (anti persetujuan ganda)
  decision text not null check (decision in ('setuju','tolak')),
  amount numeric(14,2) not null default 0, version int not null,
  decided_via text not null check (decided_via in ('portal','dicatat_cs')),
  customer_id uuid, decided_by_user uuid, recorded_by uuid,
  note text, created_at timestamptz not null default now()
);
create table if not exists public.service_repair_logs (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.service_tickets(id),
  action text not null, started_at timestamptz, finished_at timestamptz,
  result text, obstacles text, photos jsonb not null default '[]'::jsonb,
  created_by uuid, created_at timestamptz not null default now(),
  check (finished_at is null or started_at is null or finished_at >= started_at)
);
create table if not exists public.service_repair_parts (
  id uuid primary key default gen_random_uuid(),
  repair_log_id uuid not null references public.service_repair_logs(id),
  ticket_id uuid not null references public.service_tickets(id),
  product_id uuid references public.products(id),
  part_name text not null, qty numeric(10,2) not null check (qty > 0), note text
);
create table if not exists public.service_qc_runs (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.service_tickets(id),
  run_no int not null, result text not null check (result in ('lulus','tidak_lulus')),
  exception_reason text, exception_by uuid, notes text,
  created_by uuid, created_at timestamptz not null default now(),
  unique (ticket_id, run_no)
);
create table if not exists public.service_qc_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.service_qc_runs(id),
  item_key text not null, label text not null,
  result text not null check (result in ('lulus','tidak_lulus','tidak_diuji'))
);
create table if not exists public.service_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text not null unique,
  ticket_id uuid not null references public.service_tickets(id),
  branch_id uuid not null references public.branches(id),
  customer_id uuid references public.customers(id),
  total numeric(14,2) not null check (total > 0),
  status text not null default 'belum_dibayar' check (status in ('belum_dibayar','sebagian','dibayar','dibatalkan')),
  created_by uuid, created_at timestamptz not null default now(),
  void_reason text, voided_by uuid, voided_at timestamptz
);
create unique index if not exists service_invoices_one_active on public.service_invoices(ticket_id) where status <> 'dibatalkan';
create table if not exists public.service_invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.service_invoices(id),
  estimate_id uuid references public.service_estimates(id),
  kind text not null, description text not null,
  qty numeric(10,2) not null, unit_price numeric(14,2) not null, subtotal numeric(14,2) not null
);
create table if not exists public.service_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.service_invoices(id),
  amount numeric(14,2) not null check (amount > 0),
  method text not null, reference text,
  paid_at timestamptz not null default now(), received_by uuid,
  status text not null default 'aktif' check (status in ('aktif','direversal')),
  reversed_by uuid, reversed_at timestamptz, reversal_reason text
);
create table if not exists public.service_handovers (
  ticket_id uuid primary key references public.service_tickets(id),
  handed_over_at timestamptz not null default now(),
  handed_by uuid, received_by_name text, note text,
  payment_waiver_reason text, waived_by uuid
);
create table if not exists public.service_status_transitions (
  from_status public.ticket_status not null, to_status public.ticket_status not null,
  primary key (from_status, to_status)
);

create index if not exists service_diag_ticket on public.service_diagnoses(ticket_id);
create index if not exists service_est_ticket on public.service_estimates(ticket_id);
create index if not exists service_repair_ticket on public.service_repair_logs(ticket_id);
create index if not exists service_qc_ticket on public.service_qc_runs(ticket_id);
create index if not exists service_pay_invoice on public.service_payments(invoice_id);
create index if not exists service_tickets_assigned on public.service_tickets(assigned_to);

-- Kunci asing ke profiles (khusus kolom petugas; kolom pelanggan tidak diberi FK) agar nama petugas dapat ditampilkan.
do $$ declare r record; begin
  for r in select * from (values
    ('service_unit_receipts','received_by'),('service_diagnoses','created_by'),('service_estimates','created_by'),('service_estimates','sent_by'),
    ('service_repair_logs','created_by'),('service_qc_runs','created_by'),('service_qc_runs','exception_by'),('service_invoices','created_by'),
    ('service_invoices','voided_by'),('service_payments','received_by'),('service_payments','reversed_by'),('service_handovers','handed_by'),
    ('service_handovers','waived_by'),('service_estimate_decisions','recorded_by'),('service_tickets','warranty_decision_by')
  ) as x(t, c) loop
    if not exists (select 1 from pg_constraint where conname = r.t || '_' || r.c || '_fkey') then
      execute format('alter table public.%I add constraint %I foreign key (%I) references public.profiles(id)', r.t, r.t || '_' || r.c || '_fkey', r.c);
    end if;
  end loop;
end $$;

-- ============ C. Transisi status yang diizinkan ============
insert into public.service_status_transitions(from_status, to_status) values
 ('baru','menunggu_verifikasi_cs'),('baru','menunggu_unit_diserahkan'),('baru','menunggu_teknisi'),('baru','dibatalkan'),
 ('menunggu_verifikasi_cs','menunggu_unit_diserahkan'),('menunggu_verifikasi_cs','menunggu_teknisi'),('menunggu_verifikasi_cs','menunggu_kelengkapan_data'),('menunggu_verifikasi_cs','dibatalkan'),
 ('menunggu_kelengkapan_data','menunggu_unit_diserahkan'),('menunggu_kelengkapan_data','menunggu_teknisi'),('menunggu_kelengkapan_data','dibatalkan'),
 ('menunggu_unit_diserahkan','menunggu_teknisi'),('menunggu_unit_diserahkan','dibatalkan'),
 ('menunggu_teknisi','menunggu_unit_diserahkan'),('menunggu_teknisi','pemeriksaan_awal'),('menunggu_teknisi','dibatalkan'),
 ('pemeriksaan_awal','menunggu_keputusan_garansi'),('pemeriksaan_awal','menunggu_persetujuan_customer'),('pemeriksaan_awal','dibatalkan'),
 ('menunggu_keputusan_garansi','sedang_diperbaiki'),('menunggu_keputusan_garansi','pemeriksaan_awal'),('menunggu_keputusan_garansi','dibatalkan'),
 ('menunggu_persetujuan_customer','sedang_diperbaiki'),('menunggu_persetujuan_customer','estimasi_ditolak'),('menunggu_persetujuan_customer','pemeriksaan_awal'),
 ('sedang_diperbaiki','menunggu_spare_part'),('sedang_diperbaiki','pengujian_hasil'),('sedang_diperbaiki','menunggu_persetujuan_customer'),
 ('menunggu_spare_part','sedang_diperbaiki'),('menunggu_spare_part','menunggu_persetujuan_customer'),
 ('pengujian_hasil','siap_diambil'),('pengujian_hasil','sedang_diperbaiki'),
 ('siap_diambil','menunggu_pembayaran'),('siap_diambil','menunggu_pengambilan'),
 ('menunggu_pembayaran','menunggu_pengambilan'),('menunggu_pembayaran','siap_diambil'),('menunggu_pembayaran','selesai'),
 ('menunggu_pengambilan','selesai'),('menunggu_pengambilan','menunggu_pembayaran'),
 ('estimasi_ditolak','menunggu_pengambilan')
on conflict do nothing;

-- ============ D. Bucket foto servis (privat) ============
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('service-photos','service-photos', false, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- ============ E. RLS ============
-- Teknisi hanya melihat tiket yang ditugaskan kepadanya (atau antrean yang belum diambil).
-- Dibuat sebagai policy RESTRICTIVE: ditambahkan di atas policy lama, tidak mengganti apa pun.
drop policy if exists tickets_sel_tech on public.service_tickets;
create policy tickets_sel_tech on public.service_tickets as restrictive for select to authenticated
  using (auth_role() is distinct from 'technician'
         or assigned_to = auth.uid() or (assigned_to is null and status = 'menunggu_teknisi'));
drop policy if exists customers_sel_tech on public.customers;
create policy customers_sel_tech on public.customers as restrictive for select to authenticated
  using (auth_role() is distinct from 'technician'
         or exists (select 1 from public.service_tickets t where t.customer_id = customers.id));
drop policy if exists units_sel_tech on public.inventory_units;
create policy units_sel_tech on public.inventory_units as restrictive for select to authenticated
  using (auth_role() is distinct from 'technician'
         or exists (select 1 from public.service_tickets t where t.unit_id = inventory_units.id));

do $$ declare t text; begin
  foreach t in array array['service_unit_receipts','service_diagnoses','service_estimates','service_repair_logs','service_repair_parts','service_qc_runs','service_handovers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_sel', t);
    execute format('create policy %I on public.%I for select to authenticated using (exists (select 1 from public.service_tickets x where x.id = %I.ticket_id))', t || '_sel', t, t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  -- tabel anak
  alter table public.service_diagnosis_items enable row level security;
  drop policy if exists service_diagnosis_items_sel on public.service_diagnosis_items;
  create policy service_diagnosis_items_sel on public.service_diagnosis_items for select to authenticated
    using (exists (select 1 from public.service_diagnoses d where d.id = diagnosis_id));
  alter table public.service_estimate_items enable row level security;
  drop policy if exists service_estimate_items_sel on public.service_estimate_items;
  create policy service_estimate_items_sel on public.service_estimate_items for select to authenticated
    using (exists (select 1 from public.service_estimates e where e.id = estimate_id));
  alter table public.service_estimate_decisions enable row level security;
  drop policy if exists service_estimate_decisions_sel on public.service_estimate_decisions;
  create policy service_estimate_decisions_sel on public.service_estimate_decisions for select to authenticated
    using (exists (select 1 from public.service_estimates e where e.id = estimate_id));
  alter table public.service_qc_items enable row level security;
  drop policy if exists service_qc_items_sel on public.service_qc_items;
  create policy service_qc_items_sel on public.service_qc_items for select to authenticated
    using (exists (select 1 from public.service_qc_runs r where r.id = run_id));
  -- uang: tidak terbaca oleh teknisi
  alter table public.service_invoices enable row level security;
  drop policy if exists service_invoices_sel on public.service_invoices;
  create policy service_invoices_sel on public.service_invoices for select to authenticated
    using (can_access_branch(branch_id) and has_role(array['super_admin','branch_admin','sales','finance','service_staff']::public.app_role[]));
  alter table public.service_invoice_items enable row level security;
  drop policy if exists service_invoice_items_sel on public.service_invoice_items;
  create policy service_invoice_items_sel on public.service_invoice_items for select to authenticated
    using (exists (select 1 from public.service_invoices i where i.id = invoice_id));
  alter table public.service_payments enable row level security;
  drop policy if exists service_payments_sel on public.service_payments;
  create policy service_payments_sel on public.service_payments for select to authenticated
    using (exists (select 1 from public.service_invoices i where i.id = invoice_id));
  alter table public.service_status_transitions enable row level security;
  drop policy if exists service_status_transitions_sel on public.service_status_transitions;
  create policy service_status_transitions_sel on public.service_status_transitions for select to authenticated using (true);
  foreach t in array array['service_diagnosis_items','service_estimate_items','service_estimate_decisions','service_qc_items','service_invoices','service_invoice_items','service_payments','service_status_transitions'] loop
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
-- Teknisi tidak membaca uang servis lewat tiket: estimasi boleh (rincian kerja), tagihan/pembayaran tidak (policy di atas).
