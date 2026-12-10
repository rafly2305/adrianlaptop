import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { INVOICE_STATUS, TICKET_STATUS } from '@/lib/labels';
import { fdate, fdatetime, rupiah } from '@/lib/format';
import { Card, Field, PageHeader, StatusBadge, TableWrap } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { PrintButton } from '@/components/PrintButton';
import { recordPaymentAction, reversePaymentAction, voidInvoiceAction } from '../actions';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DEFAULT_METHODS = ['Tunai', 'QRIS', 'Transfer Bank', 'Kartu Debit'];

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requirePage('cashier.view');
  const inv = await run<Row | null>('invoice servis', () => ctx.sb.from('service_invoices').select('*, service_tickets(id,ticket_no,status,device_brand,device_model,device_serial,category,customers(name,phone,address)), branches(name,city)').eq('id', id).maybeSingle());
  if (!inv) notFound();
  const [items, pays, setting] = await Promise.all([
    run<Row[]>('item invoice', () => ctx.sb.from('service_invoice_items').select('*').eq('invoice_id', id).order('kind').order('description')),
    run<Row[]>('pembayaran', () => ctx.sb.from('service_payments').select('*, profiles!received_by(full_name)').eq('invoice_id', id).order('paid_at')),
    run<Row | null>('metode bayar', () => ctx.sb.from('app_settings').select('value').eq('key', 'payment_methods').maybeSingle()),
  ]);
  const methods: string[] = Array.isArray(setting?.value) && setting.value.length ? setting.value : DEFAULT_METHODS;
  const paid = pays.filter((p) => p.status === 'aktif').reduce((n, p) => n + Number(p.amount), 0);
  const remaining = Number(inv.total) - paid;
  const t = inv.service_tickets as Row;
  const open = inv.status !== 'dibatalkan' && inv.status !== 'dibayar';
  const manage = can(ctx.role, 'cashier.manage'), reverse = can(ctx.role, 'cashier.reverse');
  return (
    <>
      <PageHeader title={`Invoice ${inv.invoice_no}`} sub={<span className="flex items-center gap-2"><StatusBadge map={INVOICE_STATUS} value={inv.status} /><StatusBadge map={TICKET_STATUS} value={t.status} /></span>}
        actions={<><PrintButton label="Cetak" /><Link className="btn-ghost no-print" href="/cashier">Kembali</Link></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Rincian tagihan" className="lg:col-span-2">
          <dl className="mb-4 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-ink-500">Adrian Laptop Store</dt><dd>{inv.branches?.name}</dd></div>
            <div><dt className="text-ink-500">Tanggal</dt><dd>{fdate(inv.created_at)}</dd></div>
            <div><dt className="text-ink-500">Pelanggan</dt><dd>{t.customers?.name ?? '-'} {t.customers?.phone ?? ''}</dd></div>
            <div><dt className="text-ink-500">Tiket</dt><dd><Link className="text-brand underline" href={`/service/${t.id}`}>{t.ticket_no}</Link></dd></div>
            <div className="sm:col-span-2"><dt className="text-ink-500">Laptop</dt><dd>{[t.device_brand, t.device_model].filter(Boolean).join(' ') || '-'}{t.device_serial ? ` · SN ${t.device_serial}` : ''}</dd></div>
          </dl>
          <TableWrap><table className="tbl"><thead><tr><th>Rincian</th><th>Jenis</th><th className="text-right">Jumlah</th><th className="text-right">Harga</th><th className="text-right">Subtotal</th></tr></thead><tbody>
            {items.map((i) => <tr key={i.id}><td>{i.description}</td><td>{i.kind === 'jasa' ? 'Jasa' : 'Spare part'}</td><td className="text-right">{Number(i.qty)}</td><td className="text-right">{rupiah(i.unit_price)}</td><td className="text-right">{rupiah(i.subtotal)}</td></tr>)}
            <tr><td colSpan={4} className="text-right font-semibold">Total</td><td className="text-right font-semibold">{rupiah(inv.total)}</td></tr>
            <tr><td colSpan={4} className="text-right">Sudah dibayar</td><td className="text-right">{rupiah(paid)}</td></tr>
            <tr><td colSpan={4} className="text-right font-semibold">Sisa tagihan</td><td className="text-right font-semibold">{rupiah(inv.status === 'dibatalkan' ? 0 : remaining)}</td></tr>
          </tbody></table></TableWrap>
          {inv.void_reason && <p className="mt-3 text-sm text-bad">Dibatalkan: {inv.void_reason}</p>}
        </Card>
        <div className="space-y-4 no-print">
          {open && manage && <Card title="Catat pembayaran"><ActionForm action={recordPaymentAction} className="space-y-3" resetOnSuccess>
            <input type="hidden" name="invoice" value={inv.id} /><input type="hidden" name="ticket" value={t.id} />
            <Field label="Nominal (Rp)" hint={`Sisa tagihan ${rupiah(remaining)}`}><input className="input" type="number" name="amount" min="1" max={remaining} step="1" defaultValue={remaining} required /></Field>
            <Field label="Metode"><select className="input" name="method" defaultValue={methods[0]}>{methods.map((m) => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Referensi" hint="Wajib untuk non-tunai (no. transaksi / 4 digit kartu)."><input className="input" name="reference" maxLength={120} /></Field>
            <SubmitButton>Simpan pembayaran</SubmitButton></ActionForm></Card>}
          {open && reverse && <Card title="Batalkan invoice"><ActionForm action={voidInvoiceAction} className="space-y-3"><input type="hidden" name="invoice" value={inv.id} /><input type="hidden" name="ticket" value={t.id} />
            <Field label="Alasan"><textarea className="input" name="reason" rows={2} required minLength={5} /></Field><SubmitButton className="btn-ghost" confirm="Batalkan invoice ini?">Batalkan invoice</SubmitButton></ActionForm></Card>}
        </div>
        <Card title="Riwayat pembayaran" className="lg:col-span-3">
          {pays.length === 0 ? <p className="text-sm text-ink-500">Belum ada pembayaran.</p> : <TableWrap><table className="tbl"><thead><tr><th>Waktu</th><th>Metode</th><th>Referensi</th><th className="text-right">Nominal</th><th>Kasir</th><th>Status</th><th className="no-print" /></tr></thead><tbody>
            {pays.map((p) => <tr key={p.id}><td>{fdatetime(p.paid_at)}</td><td>{p.method}</td><td>{p.reference ?? '-'}</td><td className="text-right">{rupiah(p.amount)}</td><td>{p.profiles?.full_name ?? '-'}</td>
              <td>{p.status === 'aktif' ? 'Aktif' : `Direversal: ${p.reversal_reason ?? ''}`}</td>
              <td className="no-print">{p.status === 'aktif' && reverse && t.status !== 'selesai' && <ActionForm action={reversePaymentAction} className="flex items-end gap-1"><input type="hidden" name="invoice" value={inv.id} /><input type="hidden" name="ticket" value={t.id} /><input type="hidden" name="payment" value={p.id} /><input className="input w-40" name="reason" placeholder="Alasan reversal" required minLength={5} /><SubmitButton className="btn-ghost" confirm="Reversal pembayaran ini?">Reversal</SubmitButton></ActionForm>}</td></tr>)}
          </tbody></table></TableWrap>}
        </Card>
      </div>
    </>
  );
}
