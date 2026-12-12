import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { INVOICE_STATUS, TICKET_STATUS } from '@/lib/labels';
import { fdate, fdatetime, rupiah } from '@/lib/format';
import { computeTax, taxConfigFrom, taxLabel } from '@/lib/tax';
import { Card, Field, PageHeader, StatusBadge, TableWrap } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { RowsEditor } from '@/components/RowsEditor';
import { issueInvoiceAction, reversePaymentAction, updateInvoiceItemsAction, voidInvoiceAction } from '../actions';
import { PaymentForm } from '@/components/PaymentForm';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DEFAULT_METHODS = ['Tunai', 'QRIS', 'Transfer Bank', 'Kartu Debit'];
const ACTION_LABEL: Record<string, string> = { dibuat: 'Draf dibuat', rincian_diubah: 'Rincian dikoreksi', diterbitkan: 'Invoice diterbitkan', dibatalkan: 'Invoice dibatalkan' };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requirePage('cashier.view');
  const inv = await run<Row | null>('invoice servis', () => ctx.sb.from('service_invoices').select('*, issuer:profiles!issued_by(full_name), service_tickets(id,ticket_no,status,device_brand,device_model,device_serial,category,customers(name,phone,address)), branches(name,city)').eq('id', id).maybeSingle());
  if (!inv) notFound();
  const [items, pays, setting, changes, taxRows] = await Promise.all([
    run<Row[]>('item invoice', () => ctx.sb.from('service_invoice_items').select('*').eq('invoice_id', id).order('kind').order('description')),
    run<Row[]>('pembayaran', () => ctx.sb.from('service_payments').select('*, profiles!received_by(full_name)').eq('invoice_id', id).order('paid_at')),
    run<Row | null>('metode bayar', () => ctx.sb.from('app_settings').select('value').eq('key', 'payment_methods').maybeSingle()),
    run<Row[]>('riwayat invoice', () => ctx.sb.from('service_invoice_changes').select('id,action,reason,detail,created_at, profiles!actor_id(full_name)').eq('invoice_id', id).order('created_at')),
    run<Row[]>('pengaturan PPN', () => ctx.sb.from('app_settings').select('key,value').in('key', ['ppn_enabled', 'company_pkp', 'ppn_rate', 'ppn_method', 'ppn_dpp_numerator', 'ppn_dpp_denominator'])),
  ]);
  const methods: string[] = Array.isArray(setting?.value) && setting.value.length ? setting.value : DEFAULT_METHODS;
  const paid = pays.filter((p) => p.status === 'aktif').reduce((n, p) => n + Number(p.amount), 0);
  const t = inv.service_tickets as Row;
  const draft = inv.status === 'belum_dibayar' && !inv.issued_at;
  const cancelled = inv.status === 'dibatalkan';
  const payable = ['menunggu_pembayaran', 'sebagian'].includes(inv.status);
  const manage = can(ctx.role, 'cashier.manage'), reverse = can(ctx.role, 'cashier.reverse');
  const creator = changes.find((c) => c.action === 'dibuat')?.profiles?.full_name as string | undefined;

  // Draf: tampilkan pratinjau PPN dari pengaturan saat ini (belum final). Invoice terbit: pakai snapshot yang tersimpan.
  const subtotal = Number(inv.subtotal) || items.reduce((n, i) => n + Number(i.subtotal), 0);
  const preview = draft ? computeTax(subtotal, taxConfigFrom(Object.fromEntries(taxRows.map((r) => [r.key, r.value])))) : null;
  const taxAmount = draft ? preview!.tax : Number(inv.tax_amount);
  const grand = draft ? subtotal + taxAmount : Number(inv.total);
  const remaining = grand - paid;
  const jasa = items.filter((i) => i.kind === 'jasa').reduce((n, i) => n + Number(i.subtotal), 0);
  const part = items.filter((i) => i.kind !== 'jasa').reduce((n, i) => n + Number(i.subtotal), 0);
  const taxApplied = draft ? preview!.applied : inv.tax_applied;

  return (
    <>
      <PageHeader title={`Invoice ${inv.invoice_no}`} sub={<span className="flex items-center gap-2"><StatusBadge map={INVOICE_STATUS} value={inv.status} />{draft && <span className="text-xs text-warn">Draf, belum diterbitkan</span>}<StatusBadge map={TICKET_STATUS} value={t.status} /></span>}
        actions={<>{!draft && !cancelled && <Link className="btn-primary no-print" href={`/print/servis/invoice/${inv.id}`} target="_blank">Cetak invoice</Link>}<Link className="btn-ghost no-print" href="/cashier">Kembali</Link></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Rincian tagihan" className="lg:col-span-2">
          <dl className="mb-4 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-ink-500">Adrian Laptop Store</dt><dd>{inv.branches?.name}</dd></div>
            <div><dt className="text-ink-500">Tanggal</dt><dd>{fdate(inv.issued_at ?? inv.created_at)}</dd></div>
            <div><dt className="text-ink-500">Pelanggan</dt><dd>{t.customers?.name ?? '-'} {t.customers?.phone ?? ''}</dd></div>
            <div><dt className="text-ink-500">Tiket</dt><dd><Link className="text-brand underline" href={`/service/${t.id}`}>{t.ticket_no}</Link></dd></div>
            <div><dt className="text-ink-500">Dibuat oleh</dt><dd>{creator ?? '-'}</dd></div>
            <div><dt className="text-ink-500">Diterbitkan oleh</dt><dd>{inv.issuer?.full_name ?? (draft ? 'Belum diterbitkan' : '-')}</dd></div>
            <div className="sm:col-span-2"><dt className="text-ink-500">Laptop</dt><dd>{[t.device_brand, t.device_model].filter(Boolean).join(' ') || '-'}{t.device_serial ? ` · SN ${t.device_serial}` : ''}</dd></div>
          </dl>
          {draft && manage ? (
            <ActionForm action={updateInvoiceItemsAction} className="space-y-3">
              <input type="hidden" name="invoice" value={inv.id} /><input type="hidden" name="ticket" value={t.id} />
              <p className="rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">Periksa rincian jasa & spare part dari hasil pengerjaan teknisi. Koreksi bila perlu, isi alasannya, lalu simpan. Setelah invoice diterbitkan, rincian tidak dapat diubah.</p>
              <RowsEditor name="items" addLabel="Tambah rincian" showTotal
                columns={[{ key: 'kind', label: 'Jenis', type: 'select', options: [{ value: 'jasa', label: 'Jasa' }, { value: 'sparepart', label: 'Spare part' }] },
                  { key: 'description', label: 'Rincian', grow: true }, { key: 'qty', label: 'Jumlah', type: 'number', min: '0.01', step: '0.01' }, { key: 'unit_price', label: 'Harga satuan', type: 'number', min: '0', step: '1' }]}
                initial={items.map((i) => ({ kind: i.kind === 'jasa' ? 'jasa' : 'sparepart', description: String(i.description), qty: String(Number(i.qty)), unit_price: String(Number(i.unit_price)) }))} />
              <Field label="Alasan koreksi" hint="Wajib diisi setiap kali menyimpan. Tercatat di riwayat invoice."><input className="input" name="reason" required minLength={3} maxLength={300} /></Field>
              <SubmitButton className="btn-ghost">Simpan koreksi rincian</SubmitButton>
            </ActionForm>
          ) : (
            <TableWrap><table className="tbl"><thead><tr><th>Rincian</th><th>Jenis</th><th className="text-right">Jumlah</th><th className="text-right">Harga</th><th className="text-right">Subtotal</th></tr></thead><tbody>
              {items.map((i) => <tr key={i.id}><td>{i.description}</td><td>{i.kind === 'jasa' ? 'Jasa' : 'Spare part'}</td><td className="text-right">{Number(i.qty)}</td><td className="text-right">{rupiah(i.unit_price)}</td><td className="text-right">{rupiah(i.subtotal)}</td></tr>)}
            </tbody></table></TableWrap>
          )}
          <div className="mt-4"><TableWrap><table className="tbl"><tbody>
            <tr><td>Subtotal jasa</td><td className="text-right">{rupiah(jasa)}</td></tr>
            <tr><td>Subtotal spare part</td><td className="text-right">{rupiah(part)}</td></tr>
            <tr><td className="font-medium">Subtotal sebelum pajak</td><td className="text-right font-medium">{rupiah(subtotal)}</td></tr>
            <tr><td>{taxApplied ? <>{taxLabel(draft ? preview!.rate : Number(inv.tax_rate), draft ? preview!.method : inv.tax_method, draft ? preview!.num : inv.tax_dpp_numerator, draft ? preview!.den : inv.tax_dpp_denominator)}<div className="text-xs text-ink-500">Dasar pengenaan pajak (DPP): {rupiah(draft ? preview!.dpp : inv.tax_base)}{draft ? ' · pratinjau, final saat diterbitkan' : ' · tersimpan saat invoice diterbitkan'}</div></> : <>PPN<div className="text-xs text-ink-500">Tidak dipungut{draft ? ' (pengaturan saat ini)' : ''}</div></>}</td><td className="text-right">{rupiah(taxAmount)}</td></tr>
            <tr><td className="font-semibold">Total tagihan</td><td className="text-right font-semibold">{rupiah(grand)}</td></tr>
            <tr><td>Sudah dibayar</td><td className="text-right">{rupiah(paid)}</td></tr>
            <tr><td className="font-semibold">Sisa tagihan</td><td className="text-right font-semibold">{rupiah(cancelled ? 0 : remaining)}</td></tr>
          </tbody></table></TableWrap></div>
          <p className="mt-2 text-xs text-ink-500">Invoice ini dokumen internal, bukan faktur pajak. Faktur pajak resmi diterbitkan terpisah melalui sistem perpajakan bila diperlukan.</p>
          {inv.void_reason && <p className="mt-3 text-sm text-bad">Dibatalkan: {inv.void_reason}</p>}
        </Card>
        <div className="space-y-4 no-print">
          {draft && manage && <Card title="Terbitkan invoice"><ActionForm action={issueInvoiceAction} className="space-y-3"><input type="hidden" name="invoice" value={inv.id} /><input type="hidden" name="ticket" value={t.id} />
            <p className="text-sm text-ink-500">Menerbitkan akan mengunci rincian, menghitung PPN sesuai pengaturan, dan membuka pembayaran. Total tagihan: <b>{rupiah(grand)}</b>.</p>
            <SubmitButton confirm={`Terbitkan invoice ${inv.invoice_no} dengan total ${rupiah(grand)}? Rincian tidak dapat diubah setelah ini.`}>Terbitkan invoice</SubmitButton></ActionForm></Card>}
          {payable && manage && <Card title="Catat pembayaran"><PaymentForm key={pays.length} invoiceId={inv.id} ticketId={t.id} remaining={remaining} methods={methods} /></Card>}
          {!draft && !cancelled && inv.status !== 'dibayar' && reverse && <Card title="Batalkan invoice (admin)"><ActionForm action={voidInvoiceAction} className="space-y-3"><input type="hidden" name="invoice" value={inv.id} /><input type="hidden" name="ticket" value={t.id} />
            <Field label="Alasan"><textarea className="input" name="reason" rows={2} required minLength={5} /></Field><SubmitButton className="btn-ghost" confirm="Batalkan invoice ini?">Batalkan invoice</SubmitButton></ActionForm></Card>}
          {draft && reverse && <Card title="Batalkan draf (admin)"><ActionForm action={voidInvoiceAction} className="space-y-3"><input type="hidden" name="invoice" value={inv.id} /><input type="hidden" name="ticket" value={t.id} />
            <Field label="Alasan"><textarea className="input" name="reason" rows={2} required minLength={5} /></Field><SubmitButton className="btn-ghost" confirm="Batalkan draf invoice ini?">Batalkan draf</SubmitButton></ActionForm></Card>}
        </div>
        <Card title="Riwayat pembayaran" className="lg:col-span-3">
          {pays.length === 0 ? <p className="text-sm text-ink-500">Belum ada pembayaran.</p> : <TableWrap><table className="tbl"><thead><tr><th>No. transaksi</th><th>Waktu</th><th>Metode</th><th>Referensi</th><th className="text-right">Nominal</th><th>Kembalian</th><th>Petugas</th><th>Status</th><th className="no-print" /></tr></thead><tbody>
            {pays.map((p) => <tr key={p.id}><td className="font-mono text-xs">{p.receipt_no ?? '-'}</td><td>{fdatetime(p.paid_at)}</td><td>{p.method}</td><td>{p.reference ?? '-'}</td><td className="text-right">{rupiah(p.amount)}</td><td>{Number(p.change_amount) > 0 ? rupiah(p.change_amount) : '-'}</td><td>{p.profiles?.full_name ?? '-'}</td>
              <td>{p.status === 'aktif' ? 'Aktif' : `Direversal: ${p.reversal_reason ?? ''}`}</td>
              <td className="no-print whitespace-nowrap">{p.status === 'aktif' && <Link className="btn-ghost" href={`/print/servis/struk/${p.id}`} target="_blank">Cetak struk</Link>}{p.status === 'aktif' && reverse && t.status !== 'selesai' && <ActionForm action={reversePaymentAction} className="flex items-end gap-1"><input type="hidden" name="invoice" value={inv.id} /><input type="hidden" name="ticket" value={t.id} /><input type="hidden" name="payment" value={p.id} /><input className="input w-40" name="reason" placeholder="Alasan reversal" required minLength={5} /><SubmitButton className="btn-ghost" confirm="Reversal pembayaran ini?">Reversal</SubmitButton></ActionForm>}</td></tr>)}
          </tbody></table></TableWrap>}
        </Card>
        <Card title="Riwayat perubahan invoice" className="lg:col-span-3">
          {changes.length === 0 ? <p className="text-sm text-ink-500">Belum ada catatan perubahan (invoice dibuat sebelum fitur ini).</p> : <ul className="space-y-1 text-sm">{changes.map((c) => <li key={c.id}><span className="text-ink-500">{fdatetime(c.created_at)}</span> · <b>{ACTION_LABEL[c.action] ?? c.action}</b> oleh {c.profiles?.full_name ?? '-'}{c.reason ? ` — ${c.reason}` : ''}{c.action === 'diterbitkan' && c.detail?.total != null ? ` · total ${rupiah(c.detail.total)}` : ''}</li>)}</ul>}
        </Card>
      </div>
    </>
  );
}
