import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { customerLogoutAction } from './actions';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { claimTicketAction } from './claim-actions';
import { TICKET_STATUS } from '@/lib/labels';

export const metadata = { title: 'Dashboard Customer' };
type Ticket = { id: string; ticket_no: string; category: string; description: string; status: string; received_at: string; eta: string | null; warranty_state: string; ticket_type?: string };

function statusLabel(status: string) {
  const entry = TICKET_STATUS[status];
  return entry?.[0] ?? status;
}
function statusClass(status: string) {
  if (status === 'selesai' || status === 'siap_diambil') return 'bg-ok-soft text-ok';
  if (status === 'ditolak' || status === 'dibatalkan') return 'bg-bad-soft text-bad';
  return 'bg-warn-soft text-warn';
}

export default async function CustomerDashboard() {
  const sb = await createClient();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect('/customer/login');
  const { data: account, error: accountError } = await sb.from('customer_accounts')
    .select('customer_id, customers(name, phone)').eq('user_id', auth.user.id).maybeSingle();
  if (accountError || !account) redirect('/customer/login?e=notcustomer');
  const customer = Array.isArray(account.customers) ? account.customers[0] : account.customers;
  const { data: tickets, error } = await sb.rpc('customer_ticket_list');
  const rows = (tickets ?? []) as Ticket[];
  const active = rows.filter((t) => !['selesai', 'ditolak', 'dibatalkan'].includes(t.status)).length;
  return (
    <main className="min-h-screen bg-canvas">
      <header className="border-b border-ink-300/60 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-4">
          <div><p className="font-semibold">Adrian Laptop Store</p><p className="text-xs text-ink-500">Portal Customer</p></div>
          <form action={customerLogoutAction}><button className="btn-ghost" type="submit">Keluar</button></form>
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-5 py-8">
        <h1 className="text-2xl font-semibold">Halo, {customer?.name ?? 'Customer'}!</h1>
        <p className="mt-1 text-sm text-ink-500">Pantau perkembangan keluhan, klaim garansi, dan layanan laptop Anda di sini.</p><div className="mt-4 flex flex-wrap gap-2"><Link href="/customer/complaint" className="btn-primary">Ajukan Pengaduan</Link><Link href="/customer/warranty" className="btn-ghost">Garansi Saya</Link><Link href="/customer/warranty" className="btn-ghost">Ajukan Klaim Garansi</Link></div>
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-ink-300/60 bg-white p-4"><p className="text-sm text-ink-500">Total tiket</p><p className="mt-1 text-2xl font-semibold">{rows.length}</p></div>
          <div className="rounded-lg border border-ink-300/60 bg-white p-4"><p className="text-sm text-ink-500">Tiket aktif</p><p className="mt-1 text-2xl font-semibold">{active}</p></div>
          <div className="rounded-lg border border-ink-300/60 bg-white p-4"><p className="text-sm text-ink-500">Tiket selesai</p><p className="mt-1 text-2xl font-semibold">{rows.length - active}</p></div>
        </div>
        <section className="mt-8 rounded-lg border border-ink-300/60 bg-white p-5">
          <h2 className="font-semibold">Hubungkan tiket keluhan</h2>
          <p className="mt-1 text-sm text-ink-500">Jika tiket keluhan belum muncul di daftar, masukkan nomor tiket dan nomor telepon yang diberikan saat keluhan dicatat untuk menghubungkannya ke akun ini.</p>
          <ActionForm action={claimTicketAction} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <label className="block"><span className="label">Nomor tiket</span><input className="input font-mono" name="ticket_no" placeholder="TKT-..." required /></label>
            <label className="block"><span className="label">Nomor telepon saat keluhan dicatat</span><input className="input" name="phone" type="tel" required /></label>
            <div className="self-end"><SubmitButton>Hubungkan tiket</SubmitButton></div>
          </ActionForm>
        </section>
        <section className="mt-8">
          <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Keluhan saya</h2><span className="text-xs text-ink-500">{customer?.phone ?? ''}</span></div>
          {error ? <div role="alert" className="rounded-lg bg-bad-soft p-4 text-sm text-bad">Data keluhan belum dapat dimuat. Silakan muat ulang halaman.</div>
            : rows.length === 0 ? <div className="rounded-lg border border-dashed border-ink-300 bg-white p-8 text-center"><p className="font-medium">Belum ada tiket keluhan</p><p className="mt-1 text-sm text-ink-500">Jika sudah melaporkan keluhan di toko, hubungi Customer Service untuk memastikan tiket terhubung dengan akun ini.</p></div>
            : <div className="space-y-3">{rows.map((t) => <Link key={t.id} href={`/customer/tickets/${t.id}`} className="block rounded-lg border border-ink-300/60 bg-white p-4 transition hover:border-brand">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono text-sm font-semibold">{t.ticket_no}</span><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusClass(t.status)}`}>{statusLabel(t.status)}</span></div>
              <p className="mt-2 font-medium">{t.ticket_type === 'klaim_garansi' ? 'Klaim Garansi · ' : ''}{t.category}</p><p className="mt-1 line-clamp-2 text-sm text-ink-500">{t.description}</p>
              <p className="mt-3 text-xs text-ink-500">Tanggal masuk: {new Date(`${t.received_at}T00:00:00`).toLocaleDateString('id-ID')}</p>
            </Link>)}</div>}
        </section>
      </div>
    </main>
  );
}
