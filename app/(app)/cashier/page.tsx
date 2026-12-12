import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { TICKET_STATUS, INVOICE_STATUS } from '@/lib/labels';
import { fdate, rupiah } from '@/lib/format';
import { Chip, Empty, PageHeader, StatusBadge, TableWrap, Stat } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { createInvoiceAction } from './actions';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export default async function CashierPage() {
  const ctx = await requirePage('cashier.view');
  const manage = can(ctx.role, 'cashier.manage');
  const tickets = await run<Row[]>('tiket kasir', () => ctx.sb.from('service_tickets')
    .select('id,ticket_no,status,ticket_type,received_at,customers(name,phone),device_brand,device_model,service_invoices(id,invoice_no,total,status)')
    .in('branch_id', ctx.branchIds).in('status', ['siap_diambil', 'menunggu_pembayaran', 'menunggu_pengambilan']).order('received_at', { ascending: true }).limit(200));
  const ids = tickets.map((t) => t.id as string);
  const approved = ids.length ? await run<Row[]>('estimasi disetujui', () => ctx.sb.from('service_estimates').select('ticket_id,total').in('ticket_id', ids).eq('status', 'disetujui')) : [];
  const sum = (id: string) => approved.filter((e) => e.ticket_id === id).reduce((n, e) => n + Number(e.total), 0);
  const active = (t: Row) => (t.service_invoices as Row[] | null)?.find((i) => i.status !== 'dibatalkan');
  const ready = tickets.filter((t) => t.status === 'siap_diambil' && !active(t) && sum(t.id) > 0);
  const unpaid = tickets.filter((t) => active(t) && active(t)!.status !== 'dibayar');
  const paid = tickets.filter((t) => t.status === 'menunggu_pengambilan');
  const noCharge = tickets.filter((t) => t.status === 'siap_diambil' && !active(t) && sum(t.id) === 0);
  const Table = ({ rows, mode }: { rows: Row[]; mode: 'bill' | 'pay' | 'pick' }) => rows.length === 0 ? <Empty title="Tidak ada tiket" /> : (
    <TableWrap><table className="tbl"><thead><tr><th>Tiket</th><th>Pelanggan</th><th>Laptop</th><th>Status</th><th>Total</th><th /></tr></thead><tbody>
      {rows.map((t) => { const inv = active(t); return (<tr key={t.id}>
        <td><Link className="text-brand underline" href={`/service/${t.id}`}><Chip>{t.ticket_no}</Chip></Link></td>
        <td>{t.customers?.name ?? '-'}<div className="text-xs text-ink-500">{t.customers?.phone ?? ''}</div></td>
        <td>{[t.device_brand, t.device_model].filter(Boolean).join(' ') || '-'}</td>
        <td><StatusBadge map={TICKET_STATUS} value={t.status} />{inv && <div className="mt-1"><StatusBadge map={INVOICE_STATUS} value={inv.status} /></div>}</td>
        <td>{rupiah(inv ? inv.total : sum(t.id))}</td>
        <td className="text-right">
          {mode === 'bill' && manage && <ActionForm action={createInvoiceAction}><input type="hidden" name="ticket" value={t.id} /><SubmitButton>Buat invoice</SubmitButton></ActionForm>}
          {inv && <Link className="btn-ghost" href={`/cashier/${inv.id}`}>{mode === 'pay' ? (inv.status === 'belum_dibayar' ? 'Periksa & terbitkan' : 'Bayar') : 'Lihat'}</Link>}
          {mode === 'pick' && !inv && <Link className="btn-ghost" href={`/service/${t.id}?tab=tagihan`}>Serah terima</Link>}
        </td></tr>); })}
    </tbody></table></TableWrap>);
  return (
    <>
      <PageHeader title="Tagihan & pembayaran servis" sub="Customer Service atau Kasir membuat invoice dari biaya yang disetujui pelanggan setelah QC lulus, memeriksa/mengoreksi rincian, menerbitkannya, lalu menerima pembayaran." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3"><Stat label="Siap ditagihkan" value={ready.length} tone={ready.length ? 'warn' : undefined} /><Stat label="Belum lunas" value={unpaid.length} tone={unpaid.length ? 'warn' : undefined} /><Stat label="Menunggu diambil" value={paid.length + noCharge.length} /></div>
      <h2 className="mb-2 text-sm font-semibold">Siap ditagihkan</h2><Table rows={ready} mode="bill" />
      <h2 className="mb-2 mt-6 text-sm font-semibold">Invoice draf / belum lunas</h2><Table rows={unpaid} mode="pay" />
      <h2 className="mb-2 mt-6 text-sm font-semibold">Lunas / tanpa tagihan, menunggu serah terima</h2><Table rows={[...paid, ...noCharge]} mode="pick" />
    </>
  );
}
