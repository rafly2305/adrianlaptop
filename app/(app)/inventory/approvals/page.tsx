import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { RECEIPT_STATUS, STOCKOUT_REASONS } from '@/lib/labels';
import { fdatetime, nf } from '@/lib/format';
import { Card, Chip, Empty, PageHeader, StatusBadge, TableWrap } from '@/components/ui';
import { ActionForm } from '@/components/ActionForm';
import { decidePartUseAction, decideStockOutAction } from './actions';

type Rc = { id: string; number: string; status: string; submitted_at: string | null; procurement_orders: { number: string } | null; profiles: { full_name: string } | null };
type So = { id: string; number: string; reason_type: string; qty: number; note: string; investigation_note: string | null; requested_at: string; products: { name: string } | null; inventory_units: { internal_asset_code: string; serial_number: string | null } | null; profiles: { full_name: string } | null };
type Op = { id: string; number: string; submitted_at: string | null; profiles: { full_name: string } | null };
type Pt = { id: string; part_name: string; qty: number; products: { name: string } | null; service_tickets: { ticket_no: string } | null };

export default async function Approvals() {
  const ctx = await requirePage('approvals.view');
  const [rcs, sos, ops, pts] = await Promise.all([
    run<Rc[]>('verifikasi penerimaan', () => ctx.sb.from('goods_receipts').select('id,number,status,submitted_at,procurement_orders(number),profiles:received_by(full_name)').in('branch_id', ctx.branchIds).eq('status', 'submitted').order('submitted_at')),
    run<So[]>('pengajuan keluar', () => ctx.sb.from('stock_out_requests').select('id,number,reason_type,qty,note,investigation_note,requested_at,products(name),inventory_units(internal_asset_code,serial_number),profiles:requested_by(full_name)').in('branch_id', ctx.branchIds).eq('status', 'submitted').order('requested_at')),
    run<Op[]>('opname menunggu', () => ctx.sb.from('stock_opnames').select('id,number,submitted_at,profiles:submitted_by(full_name)').in('branch_id', ctx.branchIds).eq('status', 'submitted').order('submitted_at')),
    run<Pt[]>('spare part menunggu', () => ctx.sb.from('service_repair_parts').select('id,part_name,qty,products(name),service_tickets(ticket_no)').eq('stock_status', 'pending').order('created_at').limit(100)),
  ]);
  const decide = (action: typeof decideStockOutAction, id: string) => (
    <ActionForm action={action} className="flex flex-wrap items-center gap-2"><input type="hidden" name="id" value={id} />
      <input className="input w-48 py-1" name="note" placeholder="Catatan (wajib bila menolak)" />
      <button name="decision" value="approve" className="btn-primary">Setujui</button><button name="decision" value="reject" className="btn-ghost">Tolak</button></ActionForm>
  );
  return (
    <>
      <PageHeader title="Persetujuan Stok" sub="Semua perubahan stok yang menunggu verifikasi Admin/PIC. Anda tidak dapat menyetujui data yang Anda input sendiri (kecuali Super Admin)." />
      <Card title={`Penerimaan barang menunggu verifikasi (${rcs.length})`} className="mb-4">
        {rcs.length === 0 ? <Empty title="Tidak ada" /> : <ul className="space-y-2 text-sm">{rcs.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2"><Link className="underline" href={`/inventory/receipts/${r.id}`}>{r.number}</Link><StatusBadge map={RECEIPT_STATUS} value={r.status} />pesanan {r.procurement_orders?.number} · {r.profiles?.full_name ?? '-'} · {fdatetime(r.submitted_at)}</li>)}</ul>}
      </Card>
      <Card title={`Pengajuan barang keluar (${sos.length})`} className="mb-4">
        {sos.length === 0 ? <Empty title="Tidak ada" /> : <TableWrap><table className="tbl"><thead><tr><th>No.</th><th>Barang</th><th className="text-right">Jml</th><th>Penyebab</th><th>Pengaju</th><th>Keputusan</th></tr></thead><tbody>
          {sos.map((r) => (<tr key={r.id}><td><Chip>{r.number}</Chip><div className="text-xs text-ink-500">{fdatetime(r.requested_at)}</div></td>
            <td>{r.products?.name}{r.inventory_units && <div><Chip>{r.inventory_units.internal_asset_code}</Chip> <span className="font-mono text-xs">{r.inventory_units.serial_number}</span></div>}</td><td className="text-right">{nf(r.qty)}</td>
            <td>{STOCKOUT_REASONS[r.reason_type]}<div className="text-xs text-ink-500">{r.note}{r.investigation_note ? ` · Pemeriksaan: ${r.investigation_note}` : ''}</div></td><td>{r.profiles?.full_name ?? '-'}</td><td>{decide(decideStockOutAction, r.id)}</td></tr>))}
        </tbody></table></TableWrap>}
      </Card>
      <Card title={`Stok opname menunggu verifikasi (${ops.length})`} className="mb-4">
        {ops.length === 0 ? <Empty title="Tidak ada" /> : <ul className="space-y-2 text-sm">{ops.map((o) => <li key={o.id}><Link className="underline" href={`/inventory/opname/${o.id}`}>{o.number}</Link> · dikirim {o.profiles?.full_name ?? '-'} · {fdatetime(o.submitted_at)}</li>)}</ul>}
      </Card>
      <Card title={`Pemakaian spare part servis menunggu konfirmasi (${pts.length})`}>
        {pts.length === 0 ? <Empty title="Tidak ada" /> : <TableWrap><table className="tbl"><thead><tr><th>Tiket</th><th>Spare part</th><th className="text-right">Jml</th><th>Keputusan</th></tr></thead><tbody>
          {pts.map((p) => (<tr key={p.id}><td><Chip>{p.service_tickets?.ticket_no}</Chip></td><td>{p.products?.name ?? p.part_name}</td><td className="text-right">{nf(p.qty)}</td><td>{decide(decidePartUseAction, p.id)}</td></tr>))}
        </tbody></table></TableWrap>}
      </Card>
    </>
  );
}
