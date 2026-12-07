-- PERBAIKAN 1 — Gagal menyimpan Pengaturan (pajak, diskon, dll): "Terjadi kesalahan pada server".
-- Penyebab: audit_when_user() memanggil audit_row_change() langsung; fungsi trigger tidak boleh dipanggil
-- seperti fungsi biasa ("trigger functions can only be called as triggers"), sehingga setiap simpan
-- ke app_settings / products / profiles / branches oleh user yang login ditolak.
-- Cara pakai: Supabase -> SQL Editor -> tempel seluruh isi file ini -> Run. Aman dijalankan berulang kali,
-- tidak menyentuh data, trigger yang sudah ada otomatis memakai fungsi baru.

create or replace function audit_when_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_id uuid;
begin
  -- Seed/migrasi tanpa pengguna login tidak diaudit.
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then v_id := (to_jsonb(old) ->> 'id')::uuid; else v_id := (to_jsonb(new) ->> 'id')::uuid; end if;
  v_branch := case when tg_table_name = 'branches' then v_id else null end;
  insert into audit_logs(actor_id, branch_id, action, entity, entity_id, detail)
  values (auth.uid(), v_branch, lower(tg_op), tg_table_name, v_id,
          case when tg_op = 'UPDATE' then jsonb_build_object('before', to_jsonb(old) - 'specs', 'after', to_jsonb(new) - 'specs')
               when tg_op = 'INSERT' then jsonb_build_object('after', to_jsonb(new) - 'specs')
               else jsonb_build_object('before', to_jsonb(old) - 'specs') end);
  return coalesce(new, old);
end $$;

revoke execute on function audit_when_user() from public, anon, authenticated;
