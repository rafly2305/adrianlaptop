import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { DISCREPANCY, RECEIPT_STATUS } from '@/lib/labels';
import { fdatetime, nf } from '@/lib/format';
import { Badge, Card, Chip, PageHeader, StatusBadge, TableWrap } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { returnReceiptAction, saveReceiptAction, verifyReceiptAction } from '../../procurement/actions';

type Rc = { id: string; number: string; status: string; order_id: string; delivery_note_no: string | null; supplier_invoice_no: string | null; review_note: string | null; received_at: string; submitted_at: string | null; verified_at: string | null;
  procurement_orders: { number: string } | null; receiver: { full_name: string } | null; verifier: { full_name: string } | null };
type OI = { id: string; qty_ordered: number | null; qty_accepted: number; products: { name: string; sku: string; tracking: string } | null };
type Ln = { id: string; order_item_id: string; serial_number: string | null; qty_accepted: number; qty_rejected: number; condition: string; discrepancy: string | null; note: string | null; spec_ok: boolean; complete_ok: boolean };
const CONDS: [string, string][] = [['baru', 'Baru'], ['bekas_baik', 'Bekas - baik'], ['bekas_cukup', 'Bekas - cukup'], ['belum_diperiksa', 'Belum diperiksa']];

export default async function ReceiptDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requirePage('procurement.view');
  const r = await run<Rc | null>('penerimaan', () => ctx.sb.from('goods_receipts').select('*,procurement_orders(number),receiver:received_by(full_name),verifier:verified_by(full_name)').eq('id', id).maybeSingle());
  if (!r) notFound();
  const [oi, lines] = await Promise.all([
    run<OI[]>('item pesanan', () => ctx.sb.from('procurement_order_items').select('id,qty_ordered,qty_accepted,products(name,sku,tracking)').eq('order_id', r.order_id)),
    run<Ln[]>('baris penerimaan', () => ctx.sb.from('goods_receipt_items').select('id,order_item_id,serial_number,qty_accepted,qty_rejected,condition,discrepancy,note,spec_ok,complete_ok').eq('receipt_id', id).order('id')),
  ]);
  const editable = r.status === 'draft' && can(ctx.role, 'receipt.input');
  const verifier = r.status === 'submitted' && can(ctx.role, 'receipt.verify');
  const rem = (i: OI) => Math.max(0, (i.qty_ordered ?? 0) - i.qty_accepted);
  const total = (k: 'qty_accepted' | 'qty_rejected') => lines.reduce((a, l) => a + l[k], 0);
  return (
    <>
      <PageHeader title={`Penerimaan ${r.number}`} sub={<span className="flex items-center gap-2"><StatusBadge map={RECEIPT_STATUS} value={r.status} />Pesanan {r.procurement_orders?.number} · diperiksa {r.receiver?.full_name ?? '-'} · {fdatetime(r.received_at)}{r.verifier ? ` · diverifikasi ${r.verifier.full_name} ${fdatetime(r.verified_at)}` : ''}</span>}
        actions={<Link className="btn-ghost no-print" href={`/inventory/procurement/${r.order_id}`}>Kembali ke pesanan</Link>} />
      {r.status === 'draft' && r.review_note && <p className="mb-3 rounded border border-warn/40 bg-warn-soft p-3 text-sm text-warn">Dikembalikan PIC: {r.review_note}</p>}
      <p className="mb-3 text-sm text-ink-500">Catat hanya barang yang <b>benar-benar diterima</b>. Barang rusak/tidak sesuai/tidak lengkap dicatat sebagai ketidaksesuaian dan tidak masuk stok. Jumlah yang belum datang tidak menambah stok.</p>

      {editable ? (
        <ActionForm action={saveReceiptAction} className="space-y-4">
          <input type="hidden" name="id" value={r.id} />
          <div className="grid gap-2 sm:grid-cols-2"><input className="input" name="delivery_note" defaultValue={r.delivery_note_no ?? ''} placeholder="Nomor surat jalan" maxLength={80} /><input className="input" name="invoice" defaultValue={r.supplier_invoice_no ?? ''} placeholder="Nomor faktur supplier (opsional)" maxLength={80} /></div>
          {oi.filter((i) => rem(i) > 0).map((i) => {
            const mine = lines.filter((l) => l.order_item_id === i.id);
            const serialized = i.products?.tracking === 'serialized';
            const count = Math.min(rem(i), 40);
            return (
              <Card key={i.id} title={`${i.products?.name} · sisa pesanan ${nf(rem(i))}`}>
                {serialized ? (
                  <div className="space-y-2">
                    <input type="hidden" name="oi" value={`${i.id}|serialized|${count}`} />
                    {Array.from({ length: count }, (_, k) => {
                      const l = mine[k]; const p = `ln_${i.id}_${k}_`;
                      const result = !l ? 'skip' : l.qty_rejected > 0 ? 'reject' : 'accept';
                      return (
                        <div key={k} className="grid gap-2 rounded border border-ink-300/50 p-2 lg:grid-cols-[110px_1fr_130px_auto_1fr_1fr]">
                          <select className="input" name={p + 'result'} defaultValue={result} aria-label={`Unit ${k + 1}`}><option value="skip">Unit {k + 1}: belum tiba</option><option value="accept">Diterima</option><option value="reject">Ditolak</option></select>
                          <input className="input" name={p + 'serial'} defaultValue={l?.serial_number ?? ''} placeholder="Nomor seri" aria-label="Nomor seri" />
                          <select className="input" name={p + 'cond'} defaultValue={l?.condition ?? 'baru'} aria-label="Kondisi">{CONDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
                          <span className="flex items-center gap-3 text-xs"><label><input type="checkbox" name={p + 'spec'} defaultChecked={l?.spec_ok ?? true} /> Spesifikasi sesuai</label><label><input type="checkbox" name={p + 'comp'} defaultChecked={l?.complete_ok ?? true} /> Lengkap</label></span>
                          <select className="input" name={p + 'disc'} defaultValue={l?.discrepancy ?? ''} aria-label="Jenis ketidaksesuaian"><option value="">Ketidaksesuaian (bila ditolak)</option>{Object.entries(DISCREPANCY).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
                          <input className="input" name={p + 'note'} defaultValue={l?.note ?? ''} placeholder="Catatan" maxLength={200} />
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-4">
                    <input type="hidden" name="oi" value={`${i.id}|quantity|0`} />
                    <label className="text-sm">Diterima baik<input className="input mt-1" type="number" min={0} name={`q_${i.id}_acc`} defaultValue={mine.reduce((a, l) => a + l.qty_accepted, 0) || ''} /></label>
                    <label className="text-sm">Ditolak / tidak sesuai<input className="input mt-1" type="number" min={0} name={`q_${i.id}_rej`} defaultValue={mine.reduce((a, l) => a + l.qty_rejected, 0) || ''} /></label>
                    <label className="text-sm">Jenis ketidaksesuaian<select className="input mt-1" name={`q_${i.id}_disc`} defaultValue={mine.find((l) => l.qty_rejected > 0)?.discrepancy ?? ''}><option value="">—</option>{Object.entries(DISCREPANCY).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
                    <label className="text-sm">Catatan<input className="input mt-1" name={`q_${i.id}_note`} defaultValue={mine[0]?.note ?? ''} maxLength={200} /></label>
                  </div>
                )}
              </Card>
            );
          })}
          <div className="flex flex-wrap gap-2"><SubmitButton className="btn-ghost">Simpan sementara</SubmitButton>
            <button name="intent" value="submit" className="btn-primary">Kirim ke PIC untuk verifikasi</button></div>
        </ActionForm>
      ) : (
        <TableWrap><table className="tbl"><thead><tr><th>Barang</th><th>Nomor seri</th><th className="text-right">Diterima</th><th className="text-right">Ditolak</th><th>Kondisi</th><th>Ketidaksesuaian</th><th>Catatan</th></tr></thead><tbody>
          {lines.map((l) => { const it = oi.find((i) => i.id === l.order_item_id); return (<tr key={l.id}>
            <td>{it?.products?.name} <Chip>{it?.products?.sku}</Chip></td><td className="font-mono text-xs">{l.serial_number ?? '-'}</td>
            <td className="text-right">{nf(l.qty_accepted)}</td><td className="text-right">{l.qty_rejected ? <span className="text-bad">{nf(l.qty_rejected)}</span> : 0}</td>
            <td>{l.condition}</td><td>{l.discrepancy ? <Badge tone="bad">{DISCREPANCY[l.discrepancy] ?? l.discrepancy}</Badge> : '-'}</td><td>{l.note ?? ''}</td></tr>); })}
          <tr className="font-semibold"><td colSpan={2}>Total</td><td className="text-right">{nf(total('qty_accepted'))}</td><td className="text-right">{nf(total('qty_rejected'))}</td><td colSpan={3} /></tr>
        </tbody></table></TableWrap>
      )}
      {r.status === 'submitted' && !verifier && <p className="mt-4 rounded border border-ink-300/60 bg-canvas p-3 text-sm text-ink-500">Menunggu verifikasi Admin/PIC. Stok belum bertambah.</p>}
      {verifier && (
        <div className="no-print mt-4 grid gap-3 md:grid-cols-2">
          <Card title="Verifikasi & masukkan ke stok">
            <p className="mb-2 text-sm text-ink-500">{nf(total('qty_accepted'))} masuk stok tersedia; {nf(total('qty_rejected'))} dicatat sebagai ketidaksesuaian. Anda tidak dapat memverifikasi penerimaan yang Anda input sendiri (kecuali Super Admin).</p>
            <ActionForm action={verifyReceiptAction} className="space-y-2"><input type="hidden" name="id" value={r.id} /><input className="input" name="note" placeholder="Catatan verifikasi (opsional)" />
              <SubmitButton confirm="Verifikasi penerimaan? Barang yang diterima akan masuk stok tersedia.">Verifikasi penerimaan</SubmitButton></ActionForm>
          </Card>
          <Card title="Kembalikan ke Sales">
            <ActionForm action={returnReceiptAction} className="space-y-2"><input type="hidden" name="id" value={r.id} /><input className="input" name="note" placeholder="Bagian yang perlu diperbaiki" required minLength={3} />
              <SubmitButton className="btn-ghost">Kembalikan</SubmitButton></ActionForm>
          </Card>
        </div>
      )}
    </>
  );
}
