import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { PROC_STATUS, RECEIPT_STATUS } from '@/lib/labels';
import { fdate, fdatetime, nf, rupiah } from '@/lib/format';
import { Card, Chip, PageHeader, StatusBadge, TableWrap } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { arriveProcurementAction, cancelProcurementAction, closeProcurementAction, decideProcurementAction, orderProcurementAction, shipProcurementAction, startReceiptAction, submitProcurementAction } from '../actions';

type Item = { id: string; product_id: string; qty_requested: number; qty_ordered: number | null; unit_cost: number | null; note: string | null; qty_accepted: number; qty_rejected: number; products: { name: string; sku: string } | null };
type Order = { id: string; number: string; status: string; branch_id: string; need_note: string | null; supplier_id: string | null; order_doc_ref: string | null; order_note: string | null; shipping_info: string | null; eta: string | null; arrival_note: string | null; close_reason: string | null; decision_note: string | null;
  reported_at: string; submitted_at: string | null; decided_at: string | null; ordered_at: string | null; shipped_at: string | null; arrived_at: string | null; closed_at: string | null;
  suppliers: { name: string } | null; reporter: { full_name: string } | null; submitter: { full_name: string } | null; decider: { full_name: string } | null; orderer: { full_name: string } | null };
type Rc = { id: string; number: string; status: string; delivery_note_no: string | null; created_at: string; profiles: { full_name: string } | null };

export default async function ProcurementDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requirePage('procurement.view');
  const o = await run<Order | null>('pengadaan', () => ctx.sb.from('procurement_orders').select('*,suppliers(name),reporter:reported_by(full_name),submitter:submitted_by(full_name),decider:decided_by(full_name),orderer:ordered_by(full_name)').eq('id', id).maybeSingle());
  if (!o) notFound();
  const [items, receipts] = await Promise.all([
    run<Item[]>('item pengadaan', () => ctx.sb.from('procurement_order_items').select('id,product_id,qty_requested,qty_ordered,unit_cost,note,qty_accepted,qty_rejected,products(name,sku)').eq('order_id', id)),
    run<Rc[]>('penerimaan', () => ctx.sb.from('goods_receipts').select('id,number,status,delivery_note_no,created_at,profiles:received_by(full_name)').eq('order_id', id).order('created_at', { ascending: false })),
  ]);
  const manage = can(ctx.role, 'procurement.manage'), approve = can(ctx.role, 'procurement.approve'), input = can(ctx.role, 'receipt.input');
  const suppliers = o.status === 'approved' && manage ? await run<{ id: string; name: string }[]>('supplier', () => ctx.sb.from('suppliers').select('id,name').eq('active', true).order('name')) : [];
  const openReceipt = receipts.find((r) => r.status === 'draft' || r.status === 'submitted');
  const reasonForm = (action: typeof cancelProcurementAction, label: string, ph: string) => (
    <ActionForm action={action} className="flex flex-wrap gap-2"><input type="hidden" name="id" value={o.id} />
      <input className="input w-72" name="reason" placeholder={ph} required minLength={3} /><SubmitButton className="btn-ghost" confirm={`${label}?`}>{label}</SubmitButton></ActionForm>
  );
  return (
    <>
      <PageHeader title={`Pengadaan ${o.number}`} sub={<span className="flex items-center gap-2"><StatusBadge map={PROC_STATUS} value={o.status} />dilaporkan {fdatetime(o.reported_at)}{o.reporter ? ` oleh ${o.reporter.full_name}` : ''}</span>}
        actions={<Link className="btn-ghost no-print" href="/inventory/procurement">Kembali</Link>} />
      <Card title="Riwayat proses" className="mb-4">
        <ul className="space-y-1 text-sm">
          <li>1. Kebutuhan dilaporkan {fdatetime(o.reported_at)} — {o.reporter?.full_name ?? '-'}{o.need_note ? ` · ${o.need_note}` : ''}</li>
          {o.submitted_at && <li>2. Diajukan PIC {fdatetime(o.submitted_at)} — {o.submitter?.full_name ?? '-'}</li>}
          {o.decided_at && <li>3. Keputusan {fdatetime(o.decided_at)} — {o.decider?.full_name ?? '-'}{o.decision_note ? ` · ${o.decision_note}` : ''}</li>}
          {o.ordered_at && <li>4. Dipesan ke {o.suppliers?.name ?? '-'} {fdatetime(o.ordered_at)} · PO {o.order_doc_ref} — {o.orderer?.full_name ?? '-'}</li>}
          {o.shipped_at && <li>5. Pengiriman supplier {fdatetime(o.shipped_at)}: {o.shipping_info}{o.eta ? ` (estimasi ${fdate(o.eta)})` : ''}</li>}
          {o.arrived_at && <li>6. Barang tiba {fdatetime(o.arrived_at)}{o.arrival_note ? ` · ${o.arrival_note}` : ''}</li>}
          {o.closed_at && <li>Ditutup {fdatetime(o.closed_at)} — {o.close_reason}</li>}
        </ul>
      </Card>
      <TableWrap><table className="tbl"><thead><tr><th>Barang</th><th className="text-right">Diminta</th><th className="text-right">Dipesan</th><th className="text-right">Harga modal</th><th className="text-right">Masuk stok</th><th className="text-right">Ketidaksesuaian</th></tr></thead><tbody>
        {items.map((i) => (<tr key={i.id}><td>{i.products?.name} <Chip>{i.products?.sku}</Chip>{i.note ? <span className="text-xs text-ink-500"> · {i.note}</span> : null}</td>
          <td className="text-right">{nf(i.qty_requested)}</td><td className="text-right">{i.qty_ordered == null ? '-' : nf(i.qty_ordered)}</td><td className="text-right">{rupiah(i.unit_cost)}</td>
          <td className="text-right">{nf(i.qty_accepted)}</td><td className="text-right">{i.qty_rejected ? <span className="text-bad">{nf(i.qty_rejected)}</span> : 0}</td></tr>))}
      </tbody></table></TableWrap>

      <div className="no-print mt-4 grid gap-3 md:grid-cols-2">
        {o.status === 'need_reported' && manage && (
          <Card title="Ajukan pengadaan"><p className="mb-2 text-sm text-ink-500">Periksa kebutuhan dari Sales, lalu ajukan untuk persetujuan.</p>
            <ActionForm action={submitProcurementAction} className="space-y-2"><input type="hidden" name="id" value={o.id} /><input className="input" name="note" placeholder="Catatan pengajuan (opsional)" />
              <SubmitButton>Ajukan untuk persetujuan</SubmitButton></ActionForm></Card>
        )}
        {o.status === 'submitted' && approve && (
          <Card title="Keputusan pengadaan (CEO / Super Admin)">
            <ActionForm action={decideProcurementAction} className="space-y-2"><input type="hidden" name="id" value={o.id} /><input className="input" name="note" placeholder="Catatan (wajib bila menolak)" />
              <div className="flex gap-2"><button name="decision" value="approve" className="btn-primary">Setujui</button><button name="decision" value="reject" className="btn-ghost">Tolak</button></div></ActionForm></Card>
        )}
        {o.status === 'submitted' && !approve && <p className="rounded border border-ink-300/60 bg-canvas p-3 text-sm text-ink-500">Menunggu persetujuan CEO / Super Admin.</p>}
        {o.status === 'approved' && manage && (
          <Card title="Teruskan pesanan ke supplier" className="md:col-span-2">
            <ActionForm action={orderProcurementAction} className="space-y-3"><input type="hidden" name="id" value={o.id} />
              <div className="grid gap-2 sm:grid-cols-2">
                <select className="input" name="supplier_id" required defaultValue=""><option value="" disabled>— Pilih supplier —</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                <input className="input" name="doc_ref" placeholder="Nomor dokumen pesanan / PO" required minLength={2} />
              </div>
              {items.map((i) => (<div key={i.id} className="grid items-center gap-2 sm:grid-cols-[1fr_110px_160px]"><input type="hidden" name="item_id" value={i.id} />
                <span className="text-sm">{i.products?.name}</span>
                <input className="input" type="number" min={1} max={i.qty_requested} name={`qty_${i.id}`} defaultValue={i.qty_requested} aria-label="Jumlah dipesan" />
                <input className="input" type="number" min={0} step="1" name={`cost_${i.id}`} placeholder="Harga modal / unit" required aria-label="Harga modal" /></div>))}
              <input className="input" name="note" placeholder="Catatan pesanan (opsional)" />
              <SubmitButton>Teruskan ke supplier</SubmitButton></ActionForm>
            {suppliers.length === 0 && <p className="mt-2 text-sm text-warn">Belum ada supplier aktif — tambahkan di halaman Pengadaan Barang.</p>}
          </Card>
        )}
        {(o.status === 'ordered' || o.status === 'partially_received') && manage && (
          <Card title="Catat pengiriman dari supplier">
            <ActionForm action={shipProcurementAction} className="space-y-2"><input type="hidden" name="id" value={o.id} />
              <input className="input" name="info" placeholder="Ekspedisi / nomor resi / keterangan" required minLength={3} /><input className="input" type="date" name="eta" aria-label="Estimasi tiba" />
              <SubmitButton>Simpan info pengiriman</SubmitButton></ActionForm></Card>
        )}
        {o.status === 'shipped' && manage && (
          <Card title="Informasikan kedatangan ke Sales Toko">
            <ActionForm action={arriveProcurementAction} className="space-y-2"><input type="hidden" name="id" value={o.id} /><input className="input" name="note" placeholder="Catatan (opsional)" />
              <SubmitButton>Barang sudah tiba</SubmitButton></ActionForm></Card>
        )}
        {o.status === 'arrived' && input && (
          <Card title="Penerimaan & pemeriksaan barang">
            {openReceipt ? <Link className="btn-primary" href={`/inventory/receipts/${openReceipt.id}`}>Lanjutkan penerimaan {openReceipt.number}</Link> : (
              <><p className="mb-2 text-sm text-ink-500">Periksa jumlah, kondisi, kelengkapan, spesifikasi, dan nomor seri. Stok baru bertambah setelah PIC memverifikasi.</p>
                <ActionForm action={startReceiptAction}><input type="hidden" name="order_id" value={o.id} /><SubmitButton>Mulai periksa barang</SubmitButton></ActionForm></>)}
          </Card>
        )}
        {['need_reported', 'submitted', 'approved', 'ordered'].includes(o.status) && manage && <Card title="Batalkan pengadaan">{reasonForm(cancelProcurementAction, 'Batalkan', 'Alasan pembatalan')}</Card>}
        {['shipped', 'arrived', 'partially_received'].includes(o.status) && manage && !openReceipt && <Card title="Tutup pesanan (sisa tidak akan dikirim)">{reasonForm(closeProcurementAction, 'Tutup pesanan', 'Alasan penutupan')}</Card>}
      </div>

      {receipts.length > 0 && (
        <Card title="Penerimaan barang" className="mt-4"><ul className="space-y-1 text-sm">
          {receipts.map((r) => <li key={r.id} className="flex items-center gap-2"><Link className="underline" href={`/inventory/receipts/${r.id}`}>{r.number}</Link><StatusBadge map={RECEIPT_STATUS} value={r.status} />{r.delivery_note_no ? `SJ ${r.delivery_note_no} · ` : ''}{r.profiles?.full_name ?? '-'} · {fdatetime(r.created_at)}</li>)}
        </ul></Card>
      )}
    </>
  );
}
