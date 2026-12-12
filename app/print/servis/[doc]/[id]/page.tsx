/* eslint-disable @next/next/no-img-element, @typescript-eslint/no-explicit-any */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { fdate, fdatetime, rupiah } from '@/lib/format';
import { ServicePrintButton } from '@/components/ServicePrintButton';
import { taxLabel } from '@/lib/tax';

type Row = Record<string, any>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const CHECK: Record<string, string> = { normal: 'Normal', lecet: 'Lecet', rusak: 'Rusak', belum_diperiksa: '-', '': '-' };

/** Nota servis (/print/servis/nota/<tiket>), invoice (/print/servis/invoice/<invoice>) dan struk pembayaran (/print/servis/struk/<pembayaran>), thermal 58/80 mm. */
export default async function ServicePrint({ params, searchParams }: { params: Promise<{ doc: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { doc, id } = await params;
  if (!['nota', 'struk', 'invoice'].includes(doc) || !UUID.test(id)) notFound();
  const ctx = await requirePage('service.handover');
  const sp = await searchParams;
  const sb = ctx.sb;
  const w: 58 | 80 = one(sp.w) === '58' ? 58 : 80;
  const fs = w === 58 ? 10 : 11.5;

  let ticketId = id; let pay: Row | null = null; let inv: Row | null = null;
  if (doc === 'invoice') {
    inv = await run<Row | null>('invoice', () => sb.from('service_invoices').select('*, issuer:profiles!issued_by(full_name)').eq('id', id).maybeSingle());
    if (!inv || inv.status === 'dibatalkan' || !inv.issued_at) notFound();   // draf belum boleh dicetak sebagai invoice
    ticketId = inv.ticket_id;
  }
  if (doc === 'struk') {
    pay = await run<Row | null>('pembayaran', () => sb.from('service_payments').select('*, profiles!received_by(full_name)').eq('id', id).maybeSingle());
    if (!pay) notFound();
    inv = await run<Row | null>('invoice', () => sb.from('service_invoices').select('*').eq('id', pay!.invoice_id).maybeSingle());
    if (!inv) notFound();
    ticketId = inv.ticket_id;
  }
  const t = await run<Row | null>('tiket', () => sb.from('service_tickets').select('*, customers(name,phone,address), branches(name,city,code), inventory_units(serial_number,products(name,brand,model))').eq('id', ticketId).maybeSingle());
  if (!t) notFound();
  const [settings, logs] = await Promise.all([
    run<{ key: string; value: unknown }[]>('pengaturan', () => sb.from('app_settings').select('key,value').in('key', ['company_name', 'company_address', 'company_phone', 'receipt_footer'])),
    run<Row[]>('log cetak', () => sb.from('service_print_logs').select('id').eq('ticket_id', ticketId).eq('doc_type', doc === 'nota' ? 'nota_servis' : doc === 'invoice' ? 'invoice_servis' : 'struk_pembayaran')),
  ]);
  const st = (k: string, d = '') => String(settings.find((x) => x.key === k)?.value ?? d);
  const company = st('company_name', 'Adrian Laptop Store'), address = st('company_address'), phone = st('company_phone'), footer = st('receipt_footer', 'Terima kasih');
  const device = t.inventory_units ? [t.inventory_units.products?.brand, t.inventory_units.products?.model ?? t.inventory_units.products?.name].filter(Boolean).join(' ') : [t.device_brand, t.device_model].filter(Boolean).join(' ');
  const serial = t.inventory_units?.serial_number ?? t.device_serial;
  const Logo = <img src="/logo1.png" alt={company} style={{ height: w === 58 ? 34 : 44, width: 'auto', display: 'block' }} />;
  const Head = (
    <>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}>{Logo}</div>
      <div className="c"><b>{company}</b><br />{t.branches?.name}{t.branches?.city ? `, ${t.branches.city}` : ''}{address && <><br />{address}</>}{phone && <><br />Telp. {phone}</>}</div>
      <hr />
    </>
  );
  const css = `@page { size: ${w}mm auto; margin: 2mm; } @media print { html, body { background: #fff !important; } .paper { box-shadow: none !important; margin: 0 !important; } }
    .paper { width: ${w}mm; max-width: 100%; margin: 16px auto; padding: 6px; background: #fff; box-shadow: 0 1px 8px rgba(0,0,0,.25); font-family: ui-monospace, Menlo, Consolas, monospace; font-size: ${fs}px; line-height: 1.4; color: #000; }
    .paper .c { text-align: center; } .paper .r { display: flex; justify-content: space-between; gap: 6px; } .paper .r > span:last-child { text-align: right; }
    .paper hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; } .paper .t { text-align: center; font-weight: 700; letter-spacing: .5px; margin: 2px 0; } .paper .s { font-size: ${fs - 1.5}px; } .paper .w { white-space: pre-wrap; word-break: break-word; }`;
  const toolbar = (
    <div className="no-print" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: 12, background: '#f2f4f6', borderBottom: '1px solid #ddd' }}>
      <Link className="btn-ghost" href={doc === 'nota' ? `/service/${ticketId}` : `/cashier/${inv!.id}`}>← Kembali</Link>
      <Link className={w === 58 ? 'btn-primary' : 'btn-ghost'} href={`/print/servis/${doc}/${id}?w=58`}>Kertas 58 mm</Link>
      <Link className={w === 80 ? 'btn-primary' : 'btn-ghost'} href={`/print/servis/${doc}/${id}?w=80`}>Kertas 80 mm</Link>
      <ServicePrintButton ticket={ticketId} doc={doc === 'nota' ? 'nota_servis' : doc === 'invoice' ? 'invoice_servis' : 'struk_pembayaran'} payment={pay?.id ?? null} width={w} reprint={logs.length > 0} />
      <span style={{ fontSize: 12, color: '#5b6677' }}>Pratinjau di bawah sama dengan hasil cetak. {logs.length > 0 ? `Sudah dicetak ${logs.length}x; mencetak lagi hanya menyalin dokumen yang sama.` : ''}</span>
    </div>
  );

  if (doc === 'nota') {
    const [receipt, intake, diag, estimates] = await Promise.all([
      run<Row | null>('penerimaan', () => sb.from('service_unit_receipts').select('*').eq('ticket_id', ticketId).maybeSingle()),
      run<Row | null>('pemeriksaan awal', () => sb.from('service_claim_intake').select('*').eq('ticket_id', ticketId).maybeSingle()),
      run<Row[]>('diagnosis', () => sb.from('service_diagnoses').select('seq,inspection_result,customer_summary, items:service_diagnosis_items(damage)').eq('ticket_id', ticketId).order('seq', { ascending: false }).limit(1)),
      run<Row[]>('estimasi', () => sb.from('service_estimates').select('version,kind,status,total,est_days, items:service_estimate_items(kind,description,qty,unit_price,subtotal)').eq('ticket_id', ticketId).in('status', ['terkirim', 'disetujui', 'ditolak']).order('version')),
    ]);
    const rec = receipt ?? (intake ? { received_at: intake.checked_at, condition_notes: intake.condition_notes, accessories: intake.accessories_received, physical_check: intake.physical_check } : null);
    const approved = estimates.filter((e) => e.status === 'disetujui');
    const latest = estimates.filter((e) => e.status !== 'ditolak').slice(-1)[0] ?? estimates.slice(-1)[0];
    const approvedTotal = approved.reduce((n, e) => n + Number(e.total), 0);
    return (
      <div style={{ background: '#e9edf1', minHeight: '100vh' }}>
        <style dangerouslySetInnerHTML={{ __html: css }} />
        {toolbar}
        <div className="paper">
          {Head}
          <div className="t">NOTA SERVIS</div>
          {logs.length > 0 && <div className="c s">*** SALINAN / CETAK ULANG ***</div>}
          <div className="r"><span>No. Tiket</span><span>{t.ticket_no}</span></div>
          <div className="r"><span>Diterima</span><span>{fdatetime(rec?.received_at ?? t.received_at)}</span></div>
          <hr />
          <div className="r"><span>Pelanggan</span><span>{t.customers?.name ?? '-'}</span></div>
          <div className="r"><span>WhatsApp</span><span>{t.customers?.phone ?? '-'}</span></div>
          <div className="r"><span>Laptop</span><span>{device || '-'}</span></div>
          {serial && <div className="r"><span>No. Seri</span><span>{serial}</span></div>}
          <hr />
          <b>Keluhan</b><div className="w">{t.description}</div>
          {rec && <><hr /><b>Kondisi fisik saat diterima</b><div className="w">{rec.condition_notes}</div>
            {rec.physical_check && Object.keys(rec.physical_check).length > 0 && <div className="s">{Object.entries(rec.physical_check).map(([k, v]) => `${k}: ${CHECK[String(v)] ?? String(v)}`).join(' · ')}</div>}
            <div><b>Kelengkapan:</b> {Array.isArray(rec.accessories) && rec.accessories.length ? rec.accessories.join(', ') : 'Tidak ada'}</div></>}
          {diag[0] && <><hr /><b>Hasil diagnosis teknisi</b><div className="w">{diag[0].customer_summary || diag[0].inspection_result}</div>
            {(diag[0].items ?? []).length > 0 && <div className="s">Temuan: {(diag[0].items as Row[]).map((i) => i.damage).join('; ')}</div>}</>}
          {approved.length > 0 && <><hr /><b>Pekerjaan yang disetujui</b>
            {approved.flatMap((e) => (e.items as Row[]).map((i, n) => <div key={`${e.version}-${n}`} className="r"><span>{Number(i.qty)}x {i.description}</span><span>{rupiah(i.subtotal)}</span></div>))}</>}
          {latest && <><hr /><div className="r" style={{ fontWeight: 700 }}><span>Estimasi terakhir (v{latest.version})</span><span>{rupiah(latest.total)}</span></div>
            <div className="s">{latest.status === 'disetujui' ? 'Disetujui pelanggan' : latest.status === 'terkirim' ? 'Menunggu persetujuan pelanggan' : 'Ditolak pelanggan'}{latest.est_days != null ? ` · estimasi ${latest.est_days} hari` : ''}</div>
            {approved.length > 1 && <div className="r"><span>Total disetujui</span><span>{rupiah(approvedTotal)}</span></div>}</>}
          {t.service_warranty_note && <><hr /><b>Garansi servis</b><div className="w">{t.service_warranty_note}</div></>}
          <hr />
          <div className="s">Estimasi dapat berubah bila ditemukan kerusakan lain; tambahan biaya hanya dikerjakan setelah Anda menyetujui. Diagnosis awal tidak dipungut biaya. Harap bawa nota ini saat mengambil laptop.</div>
          <div className="r" style={{ marginTop: 18 }}><span>Pelanggan</span><span>CS</span></div>
          <div className="r" style={{ marginTop: 22 }}><span>(........)</span><span>(........)</span></div>
          <hr /><div className="c">{footer}</div>
        </div>
      </div>
    );
  }

  const [items, allPays] = await Promise.all([
    run<Row[]>('rincian tagihan', () => sb.from('service_invoice_items').select('*').eq('invoice_id', inv!.id).order('kind').order('description')),
    run<Row[]>('semua pembayaran', () => sb.from('service_payments').select('amount,status').eq('invoice_id', inv!.id)),
  ]);
  const subtotal = items.reduce((n, i) => n + Number(i.subtotal), 0);
  const paidTotal = allPays.filter((p) => p.status === 'aktif').reduce((n, p) => n + Number(p.amount), 0);
  const remaining = Number(inv!.total) - paidTotal;
  const lunas = inv!.status === 'dibayar';
  const jasa = items.filter((i) => i.kind === 'jasa'), part = items.filter((i) => i.kind !== 'jasa');
  const sumOf = (a: Row[]) => a.reduce((n, i) => n + Number(i.subtotal), 0);
  const Breakdown = (
    <>
      {jasa.length > 0 && <div className="r"><span>Subtotal jasa</span><span>{rupiah(sumOf(jasa))}</span></div>}
      {part.length > 0 && <div className="r"><span>Subtotal spare part</span><span>{rupiah(sumOf(part))}</span></div>}
      <div className="r"><span>Subtotal sebelum pajak</span><span>{rupiah(subtotal)}</span></div>
      {Number(inv!.discount) > 0 && <div className="r"><span>Diskon</span><span>-{rupiah(inv!.discount)}</span></div>}
      {inv!.tax_applied && <><div className="r s"><span>DPP</span><span>{rupiah(inv!.tax_base)}</span></div>
        <div className="r"><span>{taxLabel(Number(inv!.tax_rate), inv!.tax_method, inv!.tax_dpp_numerator, inv!.tax_dpp_denominator)}</span><span>{rupiah(inv!.tax_amount)}</span></div></>}
      <div className="r" style={{ fontWeight: 700, fontSize: fs + 2 }}><span>TOTAL TAGIHAN</span><span>{rupiah(inv!.total)}</span></div>
    </>
  );
  const Line = ({ i }: { i: Row }) => <div style={{ marginBottom: 2 }}><div>{i.description}</div><div className="r"><span>{Number(i.qty)} x {rupiah(i.unit_price)}</span><span>{rupiah(i.subtotal)}</span></div></div>;
  if (doc === 'invoice') {
    const pays = await run<Row[]>('riwayat pembayaran', () => sb.from('service_payments').select('amount,method,paid_at,status,receipt_no').eq('invoice_id', inv!.id).order('paid_at'));
    const act = pays.filter((p) => p.status === 'aktif');
    return (
      <div style={{ background: '#e9edf1', minHeight: '100vh' }}>
        <style dangerouslySetInnerHTML={{ __html: css }} />
        {toolbar}
        <div className="paper">
          {Head}
          <div className="t">INVOICE TAGIHAN SERVIS</div>
          {logs.length > 0 && <div className="c s">*** SALINAN / CETAK ULANG ***</div>}
          <div className="r"><span>No. Invoice</span><span>{inv!.invoice_no}</span></div>
          <div className="r"><span>No. Tiket</span><span>{t.ticket_no}</span></div>
          <div className="r"><span>Tanggal</span><span>{fdatetime(inv!.issued_at)}</span></div>
          <div className="r"><span>Pelanggan</span><span>{t.customers?.name ?? '-'}</span></div>
          <div className="r"><span>Laptop</span><span>{device || '-'}</span></div>
          <div className="r"><span>Petugas</span><span>{inv!.issuer?.full_name ?? '-'}</span></div>
          <hr />
          {jasa.length > 0 && <><b>Jasa perbaikan</b>{jasa.map((i) => <Line key={i.id} i={i} />)}</>}
          {part.length > 0 && <><b>Komponen / sparepart</b>{part.map((i) => <Line key={i.id} i={i} />)}</>}
          <hr />
          {Breakdown}
          <hr />
          <div className="r"><span>Sudah dibayar</span><span>{rupiah(paidTotal)}</span></div>
          <div className="r" style={{ fontWeight: 700 }}><span>Sisa tagihan</span><span>{rupiah(remaining)}</span></div>
          <div className="r" style={{ fontWeight: 700 }}><span>Status</span><span>{lunas ? 'LUNAS' : paidTotal > 0 ? 'SEBAGIAN DIBAYAR' : 'MENUNGGU PEMBAYARAN'}</span></div>
          {act.length > 0 && <><hr /><b>Riwayat pembayaran</b>{act.map((p, n) => <div key={n} className="r s"><span>{fdatetime(p.paid_at)} {p.method}</span><span>{rupiah(p.amount)}</span></div>)}</>}
          <hr /><div className="s">Dokumen ini adalah invoice/tagihan internal dan bukan faktur pajak.</div>
          <div className="c">{footer}</div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: '#e9edf1', minHeight: '100vh' }}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      {toolbar}
      <div className="paper">
        {Head}
        <div className="t">STRUK PEMBAYARAN</div>
        {logs.length > 0 && <div className="c s">*** SALINAN / CETAK ULANG ***</div>}
        {pay!.status !== 'aktif' && <div className="c" style={{ fontWeight: 700 }}>** PEMBAYARAN DIREVERSAL **</div>}
        <div className="r"><span>No. Transaksi</span><span>{pay!.receipt_no ?? '-'}</span></div>
        <div className="r"><span>No. Tiket</span><span>{t.ticket_no}</span></div>
        <div className="r"><span>Invoice</span><span>{inv!.invoice_no}</span></div>
        <div className="r"><span>Tanggal</span><span>{fdatetime(pay!.paid_at)}</span></div>
        <div className="r"><span>Pelanggan</span><span>{t.customers?.name ?? '-'}</span></div>
        <div className="r"><span>Laptop</span><span>{device || '-'}</span></div>
        <hr />
        {jasa.length > 0 && <><b>Jasa perbaikan</b>{jasa.map((i) => <Line key={i.id} i={i} />)}</>}
        {part.length > 0 && <><b>Komponen / sparepart</b>{part.map((i) => <Line key={i.id} i={i} />)}</>}
        <hr />
        {Breakdown}
        <hr />
        <div className="r"><span>Metode</span><span>{pay!.method}</span></div>
        {pay!.reference && <div className="r"><span>Ref.</span><span>{pay!.reference}</span></div>}
        <div className="r"><span>Nominal dibayar</span><span>{rupiah(pay!.amount)}</span></div>
        {/^(tunai|cash)$/i.test(pay!.method) && <><div className="r"><span>Uang diterima</span><span>{rupiah(pay!.tendered ?? pay!.amount)}</span></div>
          <div className="r"><span>Kembalian</span><span>{rupiah(pay!.change_amount ?? 0)}</span></div></>}
        {!lunas && <><div className="r"><span>Total dibayar</span><span>{rupiah(paidTotal)}</span></div><div className="r" style={{ fontWeight: 700 }}><span>Sisa tagihan</span><span>{rupiah(remaining)}</span></div></>}
        <div className="r" style={{ fontWeight: 700 }}><span>Status</span><span>{lunas ? 'LUNAS' : 'BELUM LUNAS'}</span></div>
        <div className="r"><span>Petugas</span><span>{pay!.profiles?.full_name ?? '-'}</span></div>
        {t.service_warranty_note && <><hr /><b>Garansi servis</b><div className="w">{t.service_warranty_note}</div></>}
        <hr /><div className="c">{footer}</div>
        <div className="c s">Simpan struk ini sebagai bukti pembayaran.</div>
      </div>
    </div>
  );
}
