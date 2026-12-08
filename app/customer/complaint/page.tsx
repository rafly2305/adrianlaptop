import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { createCustomerComplaintAction } from './actions';

export const metadata = { title: 'Ajukan Pengaduan' };

export default async function CustomerComplaintPage() {
  const sb = await createClient();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect('/customer/login?next=/customer/complaint');
  const { data: account } = await sb.from('customer_accounts').select('customer_id, customers(name, phone)').eq('user_id', auth.user.id).maybeSingle();
  if (!account) redirect('/customer/login?e=notcustomer');
  const customer = Array.isArray(account.customers) ? account.customers[0] : account.customers;
  return (
    <main className="min-h-screen bg-canvas">
      <header className="border-b border-ink-300/60 bg-white"><div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-5 py-4"><div><p className="font-semibold">Adrian Laptop Store</p><p className="text-xs text-ink-500">Portal Customer · Pengaduan</p></div><Link className="btn-ghost" href="/customer">Dashboard</Link></div></header>
      <div className="mx-auto max-w-3xl px-5 py-8">
        <Link href="/customer" className="text-sm text-brand underline">← Kembali ke dashboard</Link>
        <div className="mt-5 rounded-xl border border-ink-300/60 bg-white p-5 sm:p-8">
          <span className="text-xs font-semibold tracking-widest text-brand">CUSTOMER CARE · CIDODOL</span>
          <h1 className="mt-2 text-2xl font-semibold">Ajukan pengaduan</h1>
          <p className="mt-2 text-sm leading-6 text-ink-500">Ceritakan kendala yang Anda alami. Pengaduan akan dicatat sebagai tiket dan dapat dipantau melalui akun customer Anda.</p>
          <div className="mt-5 rounded-lg bg-canvas p-4 text-sm"><b>{customer?.name ?? 'Customer'}</b><p className="mt-1 text-ink-500">{customer?.phone ?? 'Nomor telepon belum tersedia'} · Cabang tujuan: Cidodol</p></div>
          <ActionForm action={createCustomerComplaintAction} className="mt-6 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label><span className="label">Merek laptop</span><input className="input" name="brand" placeholder="Contoh: Lenovo" required minLength={2} maxLength={80}/></label>
              <label><span className="label">Model laptop</span><input className="input" name="model" placeholder="Contoh: ThinkPad L14" required minLength={2} maxLength={120}/></label>
            </div>
            <label className="block"><span className="label">Kategori pengaduan</span><select className="input" name="category" required defaultValue=""><option value="" disabled>Pilih kategori</option>{['Kerusakan laptop','Kendala garansi','Kendala pelayanan','Konsultasi teknis','Lainnya'].map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            <label className="block"><span className="label">Deskripsi keluhan</span><textarea className="input" name="description" rows={5} required minLength={10} maxLength={2000} placeholder="Jelaskan kendala yang dialami, kapan mulai terjadi, dan informasi lain yang membantu pemeriksaan."/></label>
            <div className="rounded-lg border border-warn/30 bg-warn-soft p-4 text-sm text-ink-700"><b>Perlu diketahui</b><p className="mt-1">Pengajuan ini merupakan pencatatan keluhan awal. Jika laptop perlu diperiksa secara fisik, Customer Service akan memberikan arahan untuk membawa unit ke toko Cidodol.</p></div>
            <SubmitButton className="btn-primary w-full sm:w-auto">Kirim pengaduan</SubmitButton>
          </ActionForm>
        </div>
      </div>
    </main>
  );
}
