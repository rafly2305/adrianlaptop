import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { TICKET_STATUS } from '@/lib/labels';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { customerPaidServiceDecisionAction, cancelWarrantyClaimAction } from '@/app/customer/warranty/actions';

export const metadata = { title: 'Detail Keluhan / Klaim' };
type History = { id: string; kind: string; status: string | null; note: string | null; created_at: string };

export default async function CustomerTicketDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sb = await createClient();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect('/customer/login');
  const { data: account } = await sb.from('customer_accounts').select('customer_id').eq('user_id', auth.user.id).maybeSingle();
  if (!account) redirect('/customer/login');
  const { data: ticketRows } = await sb.rpc('customer_ticket_detail', { p_ticket: id });
  const ticket = ticketRows?.[0];
  if (!ticket) notFound();
  const { data: history } = await sb.rpc('customer_ticket_history', { p_ticket: id });
  const label = TICKET_STATUS[ticket.status]?.[0] ?? ticket.status;
  const badgeClass = ['selesai','siap_diambil'].includes(ticket.status) ? 'bg-ok-soft text-ok' : ['ditolak','dibatalkan'].includes(ticket.status) ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn';
  const isClaim = ticket.ticket_type === 'klaim_garansi';
  return (
    <main className="min-h-screen bg-canvas">
      <header className="border-b border-ink-300/60 bg-white"><div className="mx-auto max-w-4xl px-5 py-4"><Link href="/customer" className="text-sm text-brand underline">← Kembali ke dashboard</Link></div></header>
      <div className="mx-auto max-w-4xl px-5 py-8">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-mono text-sm text-ink-500">{ticket.ticket_no}</p><h1 className="mt-1 text-2xl font-semibold">{isClaim ? 'Detail klaim garansi' : 'Detail keluhan'}</h1></div><span className={`rounded-full px-3 py-1.5 text-sm font-medium ${badgeClass}`}>{label}</span></div>
        <section className="mt-6 rounded-lg border border-ink-300/60 bg-white p-5">
          <h2 className="font-semibold">Informasi {isClaim ? 'klaim' : 'keluhan'}</h2>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            <div><dt className="text-ink-500">Jenis masalah</dt><dd className="mt-1 font-medium">{ticket.category}</dd></div>
            <div><dt className="text-ink-500">Tanggal pengajuan</dt><dd className="mt-1">{new Date(`${ticket.received_at}T00:00:00`).toLocaleDateString('id-ID')}</dd></div>
            <div><dt className="text-ink-500">Estimasi selesai</dt><dd className="mt-1">{ticket.eta ? new Date(`${ticket.eta}T00:00:00`).toLocaleDateString('id-ID') : 'Belum ditentukan'}</dd></div>
            <div><dt className="text-ink-500">Status garansi</dt><dd className="mt-1">{ticket.warranty_state.replaceAll('_', ' ')}</dd></div>
            <div className="sm:col-span-2"><dt className="text-ink-500">Kronologi</dt><dd className="mt-1 whitespace-pre-wrap">{ticket.description}</dd></div>
            {ticket.diagnosis_summary && <div className="sm:col-span-2"><dt className="text-ink-500">Hasil diagnosis teknisi</dt><dd className="mt-1 whitespace-pre-wrap">{ticket.diagnosis_summary}</dd></div>}
            {ticket.warranty_coverage && <div><dt className="text-ink-500">Hasil cakupan garansi</dt><dd className="mt-1 font-medium">{ticket.warranty_coverage === 'ditanggung' ? 'Ditanggung garansi' : ticket.warranty_coverage === 'tidak_ditanggung' ? 'Tidak ditanggung garansi' : 'Memerlukan pemeriksaan lanjutan'}</dd></div>}
            {ticket.paid_estimate !== null && ticket.paid_estimate !== undefined && <div><dt className="text-ink-500">Estimasi servis berbayar</dt><dd className="mt-1 font-medium">{new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(Number(ticket.paid_estimate))}</dd></div>}
            {ticket.resolution && <div className="sm:col-span-2"><dt className="text-ink-500">Hasil penanganan</dt><dd className="mt-1 whitespace-pre-wrap">{ticket.resolution}</dd></div>}
          </dl>
          {isClaim && ticket.status === 'menunggu_unit_diserahkan' && <div className="mt-5 rounded-lg bg-warn-soft p-4 text-sm text-warn"><b>Unit belum diterima toko.</b><p className="mt-1">Silakan bawa laptop dan bukti pembelian ke Adrian Laptop Store. Pemeriksaan fisik dan verifikasi Customer Service dilakukan langsung di toko sebelum klaim diteruskan kepada teknisi.</p></div>}
          {isClaim && ticket.status === 'siap_diambil' && ticket.customer_approval === 'menolak' && <div className="mt-5 rounded-lg bg-warn-soft p-4 text-sm text-warn"><b>Unit siap diambil kembali.</b><p className="mt-1">Anda menolak penawaran servis berbayar. Laptop tidak diperbaiki dan dapat diambil kembali di toko.</p></div>}
          {isClaim && ticket.status === 'siap_diambil' && ticket.customer_approval !== 'menolak' && <div className="mt-5 rounded-lg bg-ok-soft p-4 text-sm text-ok"><b>Laptop siap diambil.</b><p className="mt-1">Proses perbaikan dan pengujian telah selesai. Silakan datang ke toko untuk mengambil laptop Anda.</p></div>}
        </section>
        {isClaim && ['menunggu_unit_diserahkan','menunggu_kelengkapan_data'].includes(ticket.status) && <section className="mt-5 rounded-lg border border-ink-300/60 bg-white p-5"><h2 className="font-semibold">Belum menyerahkan unit?</h2><p className="mt-1 text-sm text-ink-500">Anda dapat membatalkan pengajuan selama laptop belum diterima oleh toko.</p><div className="mt-3"><ActionForm action={cancelWarrantyClaimAction}><input type="hidden" name="ticket_id" value={ticket.id}/><SubmitButton className="btn-danger" confirm="Batalkan pengajuan klaim ini?">Batalkan pengajuan</SubmitButton></ActionForm></div></section>}
        {isClaim && ticket.status === 'menunggu_persetujuan_customer' && ticket.customer_approval === 'menunggu' && <section className="mt-5 rounded-lg border border-ink-300/60 bg-white p-5"><h2 className="font-semibold">Persetujuan servis berbayar</h2><p className="mt-1 text-sm text-ink-500">Hasil diagnosis menyatakan kerusakan tidak termasuk cakupan garansi. Anda dapat menyetujui atau menolak penawaran servis. Perbaikan berbayar hanya dilanjutkan setelah persetujuan Anda.</p><div className="mt-4 flex flex-wrap gap-3"><ActionForm action={customerPaidServiceDecisionAction}><input type="hidden" name="ticket_id" value={ticket.id}/><input type="hidden" name="decision" value="setuju"/><SubmitButton>Setujui servis</SubmitButton></ActionForm><ActionForm action={customerPaidServiceDecisionAction}><input type="hidden" name="ticket_id" value={ticket.id}/><input type="hidden" name="decision" value="menolak"/><SubmitButton className="btn-danger" confirm="Tolak penawaran servis dan hentikan proses perbaikan?">Tolak servis</SubmitButton></ActionForm></div></section>}
        <section className="mt-5 rounded-lg border border-ink-300/60 bg-white p-5">
          <h2 className="font-semibold">Perkembangan {isClaim ? 'klaim' : 'keluhan'}</h2>
          <ol className="mt-4 space-y-4">{((history ?? []) as History[]).map((h) => <li key={h.id} className="border-l-2 border-brand pl-4"><p className="text-xs text-ink-500">{new Date(h.created_at).toLocaleString('id-ID')}</p><p className="mt-1 text-sm font-medium">{h.status ? (TICKET_STATUS[h.status]?.[0] ?? h.status) : h.kind === 'komunikasi' ? 'Pesan Customer Service' : 'Pembaruan'}</p>{h.note && <p className="mt-1 whitespace-pre-wrap text-sm text-ink-600">{h.note}</p>}</li>)}</ol>
          {(!history || history.length === 0) && <p className="mt-3 text-sm text-ink-500">Belum ada pembaruan dari Customer Service.</p>}
        </section>
      </div>
    </main>
  );
}
