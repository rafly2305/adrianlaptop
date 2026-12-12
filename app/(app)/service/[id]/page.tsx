/* eslint-disable @typescript-eslint/no-explicit-any */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { signPhotos } from '@/lib/service-photos';
import { TICKET_STATUS, TICKET_TYPE, WARRANTY_STATE, WARRANTY_DECISION, DEVICE_ORIGIN } from '@/lib/labels';
import { fdate, rupiah } from '@/lib/format';
import { Card, Chip, PageHeader, StatusBadge, one } from '@/components/ui';
import { PrintButton } from '@/components/PrintButton';
import { LinkTabs } from '@/components/LinkTabs';
import { updateTicketAction } from '../actions';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { Field } from '@/components/ui';
import { ClaimIntake } from './ClaimIntake';
import { BillingPanel, DiagnosisPanel, EstimatePanel, HistoryPanel, NextStep, QcPanel, ReceiptPanel, RepairPanel, SummaryActions, approvedTotal, type Flags } from './panels';

type Row = Record<string, any>;
const TABS = ['ringkasan', 'penerimaan', 'diagnosis', 'estimasi', 'perbaikan', 'qc', 'tagihan', 'riwayat'];

export default async function TicketDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requirePage('service.view');
  const sb = ctx.sb;
  const sp = await searchParams;
  const tab = TABS.includes(one(sp.tab) ?? '') ? (one(sp.tab) as string) : 'ringkasan';
  const t = await run<Row | null>('tiket', () => sb.from('service_tickets').select('*, customers(name,phone,address), branches(name), inventory_units(id,internal_asset_code,serial_number,serial_status,products(name)), sales(id,invoice_no), assignee:profiles!assigned_to(full_name), decider:profiles!warranty_decision_by(full_name)').eq('id', id).maybeSingle());
  if (!t) notFound();
  const f: Flags = { cs: can(ctx.role, 'service.write'), tech: can(ctx.role, 'service.diagnose'), cashier: can(ctx.role, 'cashier.manage'), handover: can(ctx.role, 'service.handover'), admin: ctx.role === 'super_admin' || ctx.role === 'branch_admin' };
  const verify = can(ctx.role, 'service.verify');
  const showBilling = f.cs || f.cashier || f.handover || can(ctx.role, 'cashier.view');
  const [hist, staff, intake, receipt, diagnoses, estimates, repairs, qcRuns, invoices, handover] = await Promise.all([
    run<Row[]>('riwayat tiket', () => sb.from('service_ticket_history').select('id,kind,status,note,created_at,profiles(full_name)').eq('ticket_id', id).order('created_at', { ascending: false })),
    f.cs ? run<Row[]>('petugas teknis', () => sb.from('profiles').select('id,full_name,role').in('role', ['technician', 'service_staff', 'branch_admin']).eq('active', true).order('full_name')) : Promise.resolve([]),
    t.ticket_type === 'klaim_garansi' || t.converted_from === 'klaim_garansi' ? run<Row | null>('pemeriksaan awal klaim', () => sb.from('service_claim_intake').select('*').eq('ticket_id', id).maybeSingle()) : Promise.resolve(null),
    run<Row | null>('penerimaan', () => sb.from('service_unit_receipts').select('*').eq('ticket_id', id).maybeSingle()),
    run<Row[]>('diagnosis', () => sb.from('service_diagnoses').select('*, items:service_diagnosis_items(*), author:profiles!created_by(full_name)').eq('ticket_id', id).order('seq', { ascending: false })),
    run<Row[]>('estimasi', () => sb.from('service_estimates').select('*, items:service_estimate_items(*), decision:service_estimate_decisions(*), author:profiles!created_by(full_name)').eq('ticket_id', id).order('version', { ascending: false })),
    run<Row[]>('perbaikan', () => sb.from('service_repair_logs').select('*, parts:service_repair_parts(*), author:profiles!created_by(full_name)').eq('ticket_id', id).order('created_at', { ascending: false })),
    run<Row[]>('qc', () => sb.from('service_qc_runs').select('*, items:service_qc_items(*), author:profiles!created_by(full_name)').eq('ticket_id', id).order('run_no', { ascending: false })),
    showBilling ? run<Row[]>('invoice', () => sb.from('service_invoices').select('*, payments:service_payments(*)').eq('ticket_id', id).order('created_at', { ascending: false })) : Promise.resolve([]),
    run<Row | null>('serah terima', () => sb.from('service_handovers').select('*, officer:profiles!handed_by(full_name)').eq('ticket_id', id).maybeSingle()),
  ]);
  const photosBy: Record<string, { path: string; url: string }[]> = {};
  for (const d of diagnoses) photosBy[d.id] = await signPhotos(d.photos);
  for (const r of repairs) photosBy[r.id] = await signPhotos(r.photos);
  const receiptPhotos = receipt ? await signPhotos(receipt.photos) : [];
  const partProducts = tab === 'perbaikan' && f.tech ? await run<{ id: string; name: string; sku: string }[]>('produk spare part', () => sb.from('products').select('id,name,sku').eq('tracking', 'quantity').eq('archived', false).order('name').limit(500)) : [];
  const pending = estimates.some((e) => ['siap_dikirim', 'terkirim'].includes(e.status));
  const technicians = staff.filter((s) => s.role === 'technician') as { id: string; full_name: string }[];
  const claimClosed = ['selesai', 'ditolak', 'dibatalkan'].includes(t.status);
  const awaitingCs = estimates.filter((e) => e.status === 'siap_dikirim').length;
  const device = t.inventory_units ? `${t.inventory_units.products?.name ?? ''}` : [t.device_brand, t.device_model].filter(Boolean).join(' ');
  const tabs = [
    { key: 'ringkasan', label: 'Ringkasan' }, { key: 'penerimaan', label: 'Penerimaan' }, { key: 'diagnosis', label: 'Diagnosis', badge: diagnoses.length || undefined },
    { key: 'estimasi', label: 'Estimasi', badge: awaitingCs && f.cs ? awaitingCs : undefined }, { key: 'perbaikan', label: 'Perbaikan' }, { key: 'qc', label: 'QC' },
    ...(showBilling ? [{ key: 'tagihan', label: 'Tagihan, Pembayaran & Serah Terima' }] : []), { key: 'riwayat', label: 'Riwayat' },
  ];
  return (
    <>
      <PageHeader title={`${t.ticket_type === 'klaim_garansi' ? 'Klaim' : 'Tiket'} ${t.ticket_no}`}
        sub={<span className="flex flex-wrap items-center gap-2"><StatusBadge map={TICKET_STATUS} value={t.status} />
          {t.warranty_decision ? <StatusBadge map={WARRANTY_DECISION} value={t.warranty_decision} /> : <StatusBadge map={WARRANTY_STATE} value={t.warranty_state} />}
          <span className="rounded-full bg-info-soft px-2 py-1 text-xs text-info">{TICKET_TYPE[t.ticket_type] ?? t.ticket_type}</span>
          {t.converted_from === 'klaim_garansi' && <span className="rounded-full bg-warn-soft px-2 py-1 text-xs text-warn">Dikonversi dari klaim garansi</span>}</span>}
        actions={<>{f.handover && <Link className="btn-ghost no-print" href={`/print/servis/nota/${id}`} target="_blank">Nota servis</Link>}<PrintButton label="Cetak" /><Link className="btn-ghost no-print" href={ctx.role === 'technician' ? '/technician' : '/service'}>Kembali</Link></>} />
      <LinkTabs base={`/service/${id}`} current={tab} tabs={tabs} />

      {tab === 'ringkasan' && <div className="space-y-4">
        <NextStep t={t} f={f} estimates={estimates} />
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Rincian" className="lg:col-span-2">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div><dt className="text-ink-500">Lokasi</dt><dd>{t.branches?.name}</dd></div>
              <div><dt className="text-ink-500">Tanggal masuk / estimasi</dt><dd>{fdate(t.received_at)} / {t.eta ? fdate(t.eta) : '-'}</dd></div>
              <div><dt className="text-ink-500">Pelanggan</dt><dd>{t.customers?.name ?? '-'} {t.customers?.phone ?? ''}</dd></div>
              <div><dt className="text-ink-500">Teknisi</dt><dd>{t.assignee?.full_name ?? 'belum ditentukan'}</dd></div>
              <div className="sm:col-span-2"><dt className="text-ink-500">Laptop</dt><dd>{t.inventory_units ? <Link className="text-brand underline" href={`/inventory/units/${t.inventory_units.id}`}>{device} <Chip>{t.inventory_units.internal_asset_code}</Chip>{t.inventory_units.serial_number && <> <Chip>SN {t.inventory_units.serial_number}</Chip></>}</Link> : <>{device || '-'}{t.device_serial ? <> <Chip>SN {t.device_serial}</Chip></> : null}</>}{t.device_origin && <span className="ml-2 text-xs text-ink-500">({DEVICE_ORIGIN[t.device_origin]})</span>}</dd></div>
              {t.sales && <div><dt className="text-ink-500">Transaksi pembelian</dt><dd>{can(ctx.role, 'sales.view') ? <Link className="text-brand underline" href={`/sales/${t.sales.id}`}>{t.sales.invoice_no}</Link> : t.sales.invoice_no}</dd></div>}
              <div><dt className="text-ink-500">Jalur masuk</dt><dd>{t.intake_channel === 'walk_in' ? 'Datang langsung' : t.intake_channel === 'online' ? 'Pengajuan online' : '-'}</dd></div>
              <div className="sm:col-span-2"><dt className="text-ink-500">Keluhan pelanggan</dt><dd><b>{t.category}</b> — {t.description}</dd></div>
              {t.diagnosis_summary && <div className="sm:col-span-2"><dt className="text-ink-500">Ringkasan diagnosis (terlihat pelanggan)</dt><dd>{t.diagnosis_summary}</dd></div>}
              {t.warranty_recommendation && <div><dt className="text-ink-500">Rekomendasi teknisi</dt><dd>{String(t.warranty_recommendation).replace(/_/g, ' ')}</dd></div>}
              {t.warranty_decision_at && <div className="sm:col-span-2"><dt className="text-ink-500">Keputusan garansi</dt><dd>{t.warranty_decision?.replace(/_/g, ' ')} oleh {t.decider?.full_name ?? '-'} · {fdate(t.warranty_decision_at)} — {t.warranty_decision_reason}</dd></div>}
              {Number(approvedTotal(estimates)) > 0 && <div><dt className="text-ink-500">Biaya disetujui pelanggan</dt><dd>{rupiah(approvedTotal(estimates))}</dd></div>}
              {t.technician_notes && <div className="sm:col-span-2"><dt className="text-ink-500">Catatan teknisi (lama)</dt><dd>{t.technician_notes}</dd></div>}
              {t.resolution && <div className="sm:col-span-2"><dt className="text-ink-500">Penyelesaian</dt><dd>{t.resolution}</dd></div>}
            </dl>
            <p className="mt-3 text-xs text-ink-500">Status garansi disimpan terpisah dari status pengerjaan. Teknisi hanya memberi rekomendasi; keputusan akhir oleh Customer Service/admin.</p>
          </Card>
          <div className="lg:col-span-1"><SummaryActions t={t} f={f} staff={staff} estimates={estimates} /></div>
        </div>
        {f.cs && t.ticket_type === 'keluhan' && !['selesai', 'dibatalkan'].includes(t.status) && !['baru', 'menunggu_verifikasi_cs', 'menunggu_teknisi'].includes(t.status) && (
          <Card title="Perbarui tiket keluhan"><ActionForm action={updateTicketAction} className="space-y-3"><input type="hidden" name="id" value={t.id} /><Field label="Catatan"><input className="input" name="note" /></Field><SubmitButton>Simpan</SubmitButton></ActionForm></Card>)}
      </div>}

      {tab === 'penerimaan' && <div className="space-y-4">
        <ReceiptPanel t={t} f={f} receipt={receipt} photos={receiptPhotos} staff={staff} />
        {(t.ticket_type === 'klaim_garansi' || t.converted_from === 'klaim_garansi') && <ClaimIntake t={t} intake={intake} verify={verify && t.ticket_type === 'klaim_garansi'} claimClosed={claimClosed || t.status === 'menunggu_keputusan_garansi'} technicians={technicians} />}
      </div>}
      {tab === 'diagnosis' && <DiagnosisPanel t={t} f={f} diagnoses={diagnoses} photosBy={photosBy} />}
      {tab === 'estimasi' && <EstimatePanel t={t} f={f} estimates={estimates} diagnoses={diagnoses} hasReceipt={!!receipt} />}
      {tab === 'perbaikan' && <RepairPanel t={t} f={f} repairs={repairs} photosBy={photosBy} pending={pending} estimates={estimates} partProducts={partProducts} />}
      {tab === 'qc' && <QcPanel t={t} f={f} runs={qcRuns} />}
      {tab === 'tagihan' && showBilling && <BillingPanel t={{ ...t }} f={f} estimates={estimates} invoices={invoices} handover={handover} />}
      {tab === 'riwayat' && <HistoryPanel t={t} f={f} hist={hist} />}
    </>
  );
}
