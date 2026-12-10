/* eslint-disable @typescript-eslint/no-explicit-any */
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { customerDecideEstimateAction } from '../actions';

const rp = (n: unknown) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(n ?? 0));
const dt = (s: string) => new Date(s).toLocaleString('id-ID');
const EST: Record<string, string> = { terkirim: 'Menunggu persetujuan Anda', disetujui: 'Anda setujui', ditolak: 'Anda tolak' };
const QC: Record<string, string> = { lulus: 'Lulus', tidak_lulus: 'Tidak lulus', tidak_diuji: 'Tidak diuji' };

/** Informasi servis yang boleh dilihat pelanggan. Catatan internal & harga modal tidak pernah dikirim oleh fungsi database. */
export function ServiceInfo({ info, status, ticketId, isClaim }: { info: any; status: string; ticketId: string; isClaim: boolean }) {
  if (!info) return null;
  const estimates: any[] = info.estimates ?? [];
  const banner: [string, string, string] | null =
    status === 'estimasi_ditolak' || status === 'menunggu_pengambilan' && estimates.some((e) => e.status === 'ditolak') && !info.invoice
      ? ['bg-warn-soft text-warn', 'Laptop siap dikembalikan.', 'Anda menolak estimasi, sehingga perbaikan tidak dilanjutkan dan tidak ada biaya diagnosis. Silakan ambil laptop di toko.']
      : status === 'menunggu_pembayaran' ? ['bg-warn-soft text-warn', 'Laptop siap diambil.', 'Pembayaran dilakukan di kasir saat pengambilan laptop.']
      : status === 'menunggu_pengambilan' ? ['bg-ok-soft text-ok', 'Laptop siap diambil.', info.invoice ? 'Pembayaran sudah lunas. Silakan ambil laptop di toko.' : 'Tidak ada tagihan. Silakan ambil laptop di toko.']
      : status === 'siap_diambil' && !isClaim ? ['bg-ok-soft text-ok', 'Perbaikan dan pengujian selesai.', 'Kami akan menginformasikan tagihan dan jadwal pengambilan.']
      : null;
  return (
    <>
      {banner && <section className={`mt-5 rounded-lg p-4 text-sm ${banner[0]}`}><b>{banner[1]}</b><p className="mt-1">{banner[2]}</p></section>}
      {info.warranty_decision === 'ditanggung' && <section className="mt-5 rounded-lg bg-ok-soft p-4 text-sm text-ok"><b>Klaim ditanggung garansi.</b> Perbaikan tanpa biaya untuk kerusakan yang ditanggung.</section>}
      {info.converted_from === 'klaim_garansi' && <section className="mt-5 rounded-lg bg-warn-soft p-4 text-sm text-warn"><b>Kerusakan tidak termasuk cakupan garansi.</b> Tiket yang sama dilanjutkan sebagai servis berbayar. Anda berhak menyetujui atau menolak estimasi biaya.</section>}
      {info.receipt && <section className="mt-5 rounded-lg border border-ink-300/60 bg-white p-5"><h2 className="font-semibold">Penerimaan laptop</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          {info.receipt.received_at && <div><dt className="text-ink-500">Diterima</dt><dd>{dt(info.receipt.received_at)}</dd></div>}
          <div><dt className="text-ink-500">Kelengkapan</dt><dd>{Array.isArray(info.receipt.accessories) && info.receipt.accessories.length ? info.receipt.accessories.join(', ') : 'Tidak ada'}</dd></div>
          {info.receipt.condition_notes && <div className="sm:col-span-2"><dt className="text-ink-500">Kondisi saat diterima</dt><dd className="whitespace-pre-wrap">{info.receipt.condition_notes}</dd></div>}
        </dl></section>}
      {estimates.length > 0 && <section className="mt-5 rounded-lg border border-ink-300/60 bg-white p-5"><h2 className="font-semibold">Estimasi biaya</h2>
        <div className="mt-3 space-y-4">{estimates.map((e) => (
          <div key={e.id} className="rounded-md border border-ink-300/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><b>Versi {e.version}{e.kind === 'tambahan' ? ' (pekerjaan tambahan)' : e.origin === 'cs' ? ' (estimasi awal toko)' : ''}</b><span className="text-xs text-ink-500">{EST[e.status] ?? e.status}{e.est_days != null ? ` · estimasi ${e.est_days} hari` : ''}</span></div>
            <div className="mt-2 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-ink-500"><th>Rincian</th><th className="text-right">Jml</th><th className="text-right">Harga</th><th className="text-right">Subtotal</th></tr></thead><tbody>
              {(e.items ?? []).map((i: any, n: number) => <tr key={n}><td>{i.description} <span className="text-xs text-ink-500">({i.kind === 'jasa' ? 'jasa' : 'spare part'})</span></td><td className="text-right">{Number(i.qty)}</td><td className="text-right">{rp(i.unit_price)}</td><td className="text-right">{rp(i.subtotal)}</td></tr>)}
              <tr className="font-semibold"><td colSpan={3} className="pt-2 text-right">Total</td><td className="pt-2 text-right">{rp(e.total)}</td></tr></tbody></table></div>
            {e.customer_note && <p className="mt-2 text-sm">{e.customer_note}</p>}
            {e.change_reason && <p className="mt-1 text-xs text-ink-500">Alasan perubahan: {e.change_reason}</p>}
            {e.origin === 'cs' && e.validation === 'menunggu_validasi' && e.status !== 'ditolak' && <p className="mt-1 text-xs text-warn">Estimasi awal ini akan divalidasi teknisi setelah pemeriksaan; bila ada perbedaan, estimasi revisi akan disampaikan untuk persetujuan Anda.</p>}
            {e.decision && <p className="mt-2 text-xs text-ink-500">Keputusan Anda: {e.decision.decision === 'setuju' ? 'Setuju' : 'Tolak'} · {rp(e.decision.amount)} · {dt(e.decision.at)}</p>}
            {e.status === 'terkirim' && e.validation !== 'tidak_sesuai' && ['menunggu_persetujuan_customer', 'menunggu_teknisi', 'pemeriksaan_awal'].includes(status) && (
              <div className="mt-4 grid gap-3 border-t border-ink-300/60 pt-4 sm:grid-cols-2">
                <ActionForm action={customerDecideEstimateAction} className="space-y-2"><input type="hidden" name="ticket" value={ticketId} /><input type="hidden" name="estimate" value={e.id} /><input type="hidden" name="decision" value="setuju" />
                  <p className="text-xs text-ink-500">Dengan menyetujui, Anda menerima biaya {rp(e.total)} dan pekerjaan dimulai.</p><SubmitButton confirm={`Setujui estimasi ${rp(e.total)}?`}>Setujui estimasi</SubmitButton></ActionForm>
                <ActionForm action={customerDecideEstimateAction} className="space-y-2"><input type="hidden" name="ticket" value={ticketId} /><input type="hidden" name="estimate" value={e.id} /><input type="hidden" name="decision" value="tolak" />
                  <input className="input" name="note" placeholder="Alasan penolakan" required minLength={3} maxLength={500} /><SubmitButton className="btn-ghost" confirm="Tolak estimasi? Perbaikan tidak dilanjutkan, tanpa biaya diagnosis.">Tolak estimasi</SubmitButton></ActionForm>
              </div>)}
          </div>))}</div></section>}
      {info.qc && <section className="mt-5 rounded-lg border border-ink-300/60 bg-white p-5"><h2 className="font-semibold">Pengujian akhir (QC): {QC[info.qc.result] ?? info.qc.result}</h2>
        <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">{(info.qc.items ?? []).map((i: any, n: number) => <li key={n} className="flex justify-between gap-2"><span>{i.label}</span><span className="text-ink-500">{QC[i.result] ?? i.result}</span></li>)}</ul></section>}
      {info.invoice && <section className="mt-5 rounded-lg border border-ink-300/60 bg-white p-5"><h2 className="font-semibold">Tagihan</h2>
        <p className="mt-2 text-sm">Invoice {info.invoice.invoice_no}: total {rp(info.invoice.total)}, sudah dibayar {rp(info.invoice.paid)}.</p></section>}
    </>
  );
}
