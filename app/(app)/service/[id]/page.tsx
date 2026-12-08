import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { TICKET_STATUS, WARRANTY_STATE } from '@/lib/labels';
import { fdate, fdatetime } from '@/lib/format';
import { Card, Chip, Field, PageHeader, StatusBadge } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { PrintButton } from '@/components/PrintButton';
import { updateTicketAction, recordClaimIntakeAction, recordClaimDiagnosisAction, updateClaimProgressAction, rejectClaimIntakeAction } from '../actions';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const CHECK_OPTIONS = [{ value: 'normal', label: 'Tidak terlihat kerusakan' }, { value: 'ada_kerusakan', label: 'Terlihat kerusakan' }, { value: 'tidak_diperiksa', label: 'Belum diperiksa' }];

export default async function TicketDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requirePage('service.view');
  const sb = ctx.sb;
  const t = await run<Row | null>('tiket', () => sb.from('service_tickets').select('*, customers(name,phone,address), branches(name), inventory_units(id,internal_asset_code,serial_number,serial_status,products(name)), sales(id,invoice_no), assignee:profiles!assigned_to(full_name)').eq('id', id).maybeSingle());
  if (!t) notFound();
  const [hist, staff, intake] = await Promise.all([
    run<Row[]>('riwayat tiket', () => sb.from('service_ticket_history').select('id,kind,status,note,created_at,profiles(full_name)').eq('ticket_id', id).order('created_at', { ascending: false })),
    run<{ id: string; full_name: string; role: string }[]>('petugas teknis', () => sb.from('profiles').select('id,full_name,role').in('role', ['technician','service_staff','branch_admin']).eq('active', true).order('full_name')),
    t.ticket_type === 'klaim_garansi' ? run<Row | null>('pemeriksaan awal klaim', () => sb.from('service_claim_intake').select('*').eq('ticket_id', id).maybeSingle()) : Promise.resolve(null),
  ]);
  const write = can(ctx.role, 'service.write');
  const verify = can(ctx.role, 'service.verify');
  const diagnose = can(ctx.role, 'service.diagnose');
  const technicians = staff.filter((s) => s.role === 'technician');
  const isClaim = t.ticket_type === 'klaim_garansi';
  const claimClosed = ['selesai','ditolak','dibatalkan'].includes(t.status);
  const physical = intake?.physical_check ?? {};
  return (
    <>
      <PageHeader title={`${isClaim ? 'Klaim' : 'Tiket'} ${t.ticket_no}`} sub={<span className="flex flex-wrap items-center gap-2"><StatusBadge map={TICKET_STATUS} value={t.status} /><StatusBadge map={WARRANTY_STATE} value={t.warranty_state} />{isClaim && <span className="rounded-full bg-info-soft px-2 py-1 text-xs text-info">Klaim Garansi</span>}</span>}
        actions={<><PrintButton label="Cetak" /><Link className="btn-ghost no-print" href="/service">Kembali</Link></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Rincian" className="lg:col-span-2">
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div><dt className="text-ink-500">Lokasi</dt><dd>{t.branches?.name}</dd></div>
            <div><dt className="text-ink-500">Tanggal masuk / estimasi</dt><dd>{fdate(t.received_at)} / {t.eta ? fdate(t.eta) : '-'}</dd></div>
            <div><dt className="text-ink-500">Pelanggan</dt><dd>{t.customers?.name ?? '-'} {t.customers?.phone ?? ''}</dd></div>
            <div><dt className="text-ink-500">Penanggung jawab</dt><dd>{t.assignee?.full_name ?? 'belum ditentukan'}</dd></div>
            <div className="sm:col-span-2"><dt className="text-ink-500">Unit</dt><dd>{t.inventory_units ? <Link className="text-brand underline" href={`/inventory/units/${t.inventory_units.id}`}>{t.inventory_units.products?.name} <Chip>{t.inventory_units.internal_asset_code}</Chip>{t.inventory_units.serial_number && <> <Chip>SN {t.inventory_units.serial_number}</Chip></>}</Link> : 'tidak terkait unit'}</dd></div>
            {t.sales && <div><dt className="text-ink-500">Transaksi</dt><dd>{can(ctx.role, 'sales.view') ? <Link className="text-brand underline" href={`/sales/${t.sales.id}`}>{t.sales.invoice_no}</Link> : t.sales.invoice_no}</dd></div>}
            <div className="sm:col-span-2"><dt className="text-ink-500">Kategori & deskripsi</dt><dd><b>{t.category}</b> — {t.description}</dd></div>
            {t.diagnosis_summary && <div className="sm:col-span-2"><dt className="text-ink-500">Ringkasan diagnosis</dt><dd>{t.diagnosis_summary}</dd></div>}
            {t.damage_cause && <div className="sm:col-span-2"><dt className="text-ink-500">Penyebab kerusakan menurut teknisi</dt><dd>{t.damage_cause}</dd></div>}
            {t.warranty_coverage && <div><dt className="text-ink-500">Cakupan garansi</dt><dd>{t.warranty_coverage}</dd></div>}
            {t.paid_estimate !== null && t.paid_estimate !== undefined && <div><dt className="text-ink-500">Estimasi biaya servis</dt><dd>{new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(Number(t.paid_estimate))}</dd></div>}
            {t.technician_notes && <div className="sm:col-span-2"><dt className="text-ink-500">Catatan teknisi internal</dt><dd>{t.technician_notes}</dd></div>}
            {t.repair_test_result && <div className="sm:col-span-2"><dt className="text-ink-500">Hasil pengujian perbaikan</dt><dd>{t.repair_test_result}</dd></div>}
            {t.resolution && <div className="sm:col-span-2"><dt className="text-ink-500">Penyelesaian</dt><dd>{t.resolution}</dd></div>}
          </dl>
          <p className="mt-3 text-xs text-ink-500">Status garansi dihitung dari data garansi unit dan tanggal pengajuan. Hasil akhir cakupan garansi ditentukan setelah diagnosis teknisi.</p>
        </Card>

        {isClaim ? <>
          <Card title="Pemeriksaan awal Customer Service">
            {intake?.checked_at && <p className="mb-3 text-xs text-ink-500">Pembaruan terakhir: {fdatetime(intake.checked_at)}</p>}
            {intake && <div className="mb-4 space-y-1 text-xs"><p>Nota: {intake.invoice_verified ? 'Terverifikasi' : 'Belum terverifikasi'}</p><p>Identitas: {intake.buyer_identity_verified ? 'Terverifikasi' : 'Belum terverifikasi'}</p><p>Kecocokan unit: {intake.unit_match_verified ? 'Sesuai' : 'Belum sesuai / belum diperiksa'}</p><p>Unit diterima: {intake.unit_handed_over ? 'Ya' : 'Belum'}</p></div>}
            {intake && <div className="mb-4 rounded-md bg-canvas p-3 text-xs"><p className="font-semibold">Kondisi awal yang dicatat CS</p><p className="mt-1">Layar: {physical.layar ?? 'Belum diperiksa'} · Bodi: {physical.bodi ?? 'Belum diperiksa'} · Engsel: {physical.engsel ?? 'Belum diperiksa'}</p><p>Port: {physical.port ?? 'Belum diperiksa'} · Indikasi cairan: {physical.indikasi_cairan ?? 'Belum diperiksa'} · Kondisi menyala: {physical.kondisi_menyala ?? 'Belum diperiksa'}</p><p className="mt-2">Kelengkapan: {Array.isArray(intake.accessories_received) ? intake.accessories_received.join(', ') || 'Tidak dicatat' : 'Tidak dicatat'}</p>{intake.condition_notes && <p className="mt-1 whitespace-pre-wrap">Catatan kondisi: {intake.condition_notes}</p>}{intake.customer_statement && <p className="mt-1 whitespace-pre-wrap">Kronologi customer: {intake.customer_statement}</p>}{intake.initial_assessment && <p className="mt-1 whitespace-pre-wrap">Catatan awal CS: {intake.initial_assessment}</p>}</div>}
            {verify && !claimClosed ? <ActionForm action={recordClaimIntakeAction} className="space-y-3"><input type="hidden" name="id" value={t.id}/>
              <Field label="Nota / invoice diperiksa"><select className="input" name="invoice_verified" defaultValue={intake?.invoice_verified ? 'yes' : 'no'}><option value="no">Belum / tidak cocok</option><option value="yes">Ya, cocok</option></select></Field>
              <Field label="Identitas pembeli diperiksa"><select className="input" name="identity_verified" defaultValue={intake?.buyer_identity_verified ? 'yes' : 'no'}><option value="no">Belum / tidak cocok</option><option value="yes">Ya, cocok</option></select></Field>
              <Field label="Unit sesuai transaksi"><select className="input" name="unit_match_verified" defaultValue={intake?.unit_match_verified ? 'yes' : 'no'}><option value="no">Belum / tidak cocok</option><option value="yes">Ya, sesuai</option></select></Field>
              <Field label="Laptop sudah diserahkan secara fisik"><select className="input" name="unit_handed_over" defaultValue={intake?.unit_handed_over ? 'yes' : 'no'}><option value="no">Belum diserahkan</option><option value="yes">Sudah diterima toko</option></select></Field>
              <p className="border-t border-ink-300/60 pt-2 text-xs font-semibold text-ink-500">Checklist kondisi fisik awal</p>
              {([['physical_screen','Layar','layar'],['physical_body','Bodi','bodi'],['physical_hinge','Engsel','engsel'],['physical_port','Port','port'],['physical_liquid','Indikasi cairan','indikasi_cairan'],['physical_power','Kondisi menyala','kondisi_menyala']] as const).map(([name,label,key]) => <Field key={name} label={label}><select className="input" name={name} defaultValue={physical[key] ?? 'tidak_diperiksa'}>{CHECK_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>)}
              <Field label="Kelengkapan yang diterima" hint="Pisahkan dengan koma, contoh: laptop, charger, tas."><input className="input" name="accessories" defaultValue={Array.isArray(intake?.accessories_received) ? intake.accessories_received.join(', ') : ''}/></Field>
              <Field label="Kondisi fisik / catatan pemeriksaan"><textarea className="input" name="condition_notes" rows={2} defaultValue={intake?.condition_notes ?? ''}/></Field>
              <Field label="Kronologi menurut customer"><textarea className="input" name="customer_statement" rows={2} defaultValue={intake?.customer_statement ?? t.description}/></Field>
              <Field label="Catatan awal CS (bukan diagnosis teknis)"><textarea className="input" name="initial_assessment" rows={2} defaultValue={intake?.initial_assessment ?? ''}/></Field>
              <Field label="Pesan untuk customer (opsional)" hint="Pesan ini akan terlihat pada riwayat klaim di dashboard customer."><textarea className="input" name="customer_update" rows={2} placeholder="Contoh: Mohon membawa nota pembelian asli untuk melengkapi verifikasi."/></Field>
              <Field label="Teknisi yang ditugaskan" hint="Boleh dikosongkan jika belum ada teknisi tersedia."><select className="input" name="assigned_to" defaultValue={t.assigned_to ?? ''}><option value="">Belum ditentukan</option>{technicians.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></Field>
              <SubmitButton>Simpan pemeriksaan awal</SubmitButton>
            </ActionForm> : <p className="text-sm text-ink-500">{claimClosed ? 'Klaim sudah ditutup.' : 'Pemeriksaan awal hanya dapat diubah oleh Customer Service atau administrator.'}</p>}
            {verify && !claimClosed && <div className="mt-4 border-t border-ink-300/60 pt-4"><p className="mb-2 text-sm font-semibold">Tolak pada tahap verifikasi CS</p><ActionForm action={rejectClaimIntakeAction} className="space-y-2"><input type="hidden" name="id" value={t.id}/><Field label="Alasan penolakan"><textarea className="input" name="reason" rows={2} required minLength={5} placeholder="Contoh: nomor invoice tidak sesuai dengan unit yang diserahkan."/></Field><SubmitButton className="btn-danger" confirm="Tolak klaim ini berdasarkan hasil verifikasi Customer Service?">Tolak klaim</SubmitButton></ActionForm></div>}
          </Card>
          <Card title="Diagnosis teknisi" className="lg:col-span-2">
            {t.diagnosis_summary && <div className="mb-4 rounded-md bg-canvas p-3 text-sm"><p><b>Diagnosis:</b> {t.diagnosis_summary}</p><p className="mt-1"><b>Penyebab:</b> {t.damage_cause}</p><p className="mt-1"><b>Cakupan:</b> {t.warranty_coverage}</p></div>}
            {diagnose && !claimClosed ? <ActionForm action={recordClaimDiagnosisAction} className="grid gap-3 sm:grid-cols-2"><input type="hidden" name="id" value={t.id}/>
              <Field label="Ringkasan hasil pemeriksaan" className="sm:col-span-2"><textarea className="input" name="summary" rows={3} defaultValue={t.diagnosis_summary ?? ''} required/></Field>
              <Field label="Penyebab kerusakan"><textarea className="input" name="cause" rows={2} defaultValue={t.damage_cause ?? ''} required/></Field>
              <Field label="Keputusan cakupan garansi"><select className="input" name="coverage" defaultValue={t.warranty_coverage ?? 'perlu_pemeriksaan_lanjutan'}><option value="ditanggung">Ditanggung garansi</option><option value="tidak_ditanggung">Tidak ditanggung garansi</option><option value="perlu_pemeriksaan_lanjutan">Perlu pemeriksaan lanjutan</option></select></Field>
              <Field label="Estimasi biaya servis (Rp)" hint="Isi jika kerusakan tidak ditanggung garansi."><input className="input" type="number" min="0" step="1000" name="estimate" defaultValue={t.paid_estimate ?? ''}/></Field>
              <Field label="Catatan teknisi internal"><textarea className="input" name="note" rows={2} defaultValue={t.technician_notes ?? ''}/></Field>
              <div className="sm:col-span-2"><SubmitButton>Simpan diagnosis teknisi</SubmitButton></div>
            </ActionForm> : <p className="text-sm text-ink-500">{claimClosed ? 'Klaim sudah ditutup.' : 'Diagnosis teknis akan diisi oleh petugas dengan peran Teknisi atau administrator.'}</p>}
          </Card>
          <Card title="Perkembangan dan penyelesaian klaim" className="lg:col-span-3">
            {diagnose && !claimClosed ? <ActionForm action={updateClaimProgressAction} className="grid gap-3 sm:grid-cols-2"><input type="hidden" name="id" value={t.id}/>
              <Field label="Status berikutnya"><select className="input" name="status" defaultValue={t.customer_approval === 'menolak' ? 'selesai' : !t.diagnosis_summary || t.status === 'menunggu_persetujuan_customer' || t.warranty_coverage === 'perlu_pemeriksaan_lanjutan' ? 'pemeriksaan_lanjutan' : 'sedang_diperbaiki'}>{[['pemeriksaan_lanjutan','Pemeriksaan lanjutan'],['menunggu_spare_part','Menunggu spare part'],['sedang_diperbaiki','Sedang diperbaiki'],['pengujian_hasil','Pengujian hasil perbaikan'],['siap_diambil','Siap diambil'],['selesai','Selesai / unit diserahkan'],['ditolak','Ditolak'],['dibatalkan','Dibatalkan']].map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field label="Estimasi selesai"><input className="input" type="date" name="eta" defaultValue={t.eta ?? ''}/></Field>
              <Field label="Catatan perkembangan untuk riwayat customer" className="sm:col-span-2"><textarea className="input" name="note" rows={2} required placeholder="Informasi yang akan terlihat oleh customer..."/></Field>
              <Field label="Hasil pengujian" className="sm:col-span-2"><textarea className="input" name="test_result" rows={2} defaultValue={t.repair_test_result ?? ''}/></Field>
              <Field label="Penyelesaian / alasan penolakan" className="sm:col-span-2"><textarea className="input" name="resolution" rows={2} defaultValue={t.resolution ?? ''}/></Field>
              <div className="sm:col-span-2"><SubmitButton>Simpan perkembangan</SubmitButton></div>
            </ActionForm> : <p className="text-sm text-ink-500">{claimClosed ? 'Klaim sudah ditutup.' : 'Perkembangan teknis hanya dapat diperbarui oleh Teknisi atau administrator.'}</p>}
          </Card>
        </> : write && <Card title="Perbarui tiket"><ActionForm action={updateTicketAction} className="space-y-3"><input type="hidden" name="id" value={t.id}/><Field label="Status"><select className="input" name="status" defaultValue={t.status}>{['baru','menunggu_teknisi','diproses','menunggu_spare_part','menunggu_pelanggan','selesai','ditolak'].map((k) => <option key={k} value={k}>{TICKET_STATUS[k]?.[0] ?? k}</option>)}</select></Field><Field label="Penanggung jawab"><select className="input" name="assigned_to" defaultValue={t.assigned_to ?? ''}><option value="">(tidak diubah)</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></Field><Field label="Estimasi selesai"><input className="input" type="date" name="eta" defaultValue={t.eta ?? ''}/></Field><Field label="Jenis catatan"><select className="input" name="kind" defaultValue="tindakan"><option value="tindakan">Tindakan</option><option value="komunikasi">Komunikasi pelanggan</option><option value="catatan">Catatan</option></select></Field><Field label="Catatan / pembaruan"><textarea className="input" name="note" rows={2}/></Field><Field label="Catatan teknisi"><textarea className="input" name="tech_notes" rows={2} defaultValue={t.technician_notes ?? ''}/></Field><Field label="Penyelesaian"><textarea className="input" name="resolution" rows={2} defaultValue={t.resolution ?? ''}/></Field><SubmitButton>Simpan</SubmitButton></ActionForm></Card>}
        <Card title="Riwayat tindakan & komunikasi" className="lg:col-span-3"><ol className="space-y-3 text-sm">{hist.map((h) => <li key={h.id} className="border-l-2 border-brand pl-3"><div className="flex flex-wrap items-center gap-2"><span className="text-ink-500">{fdatetime(h.created_at)}</span><span>{h.profiles?.full_name ?? 'sistem'}</span>{h.status && <StatusBadge map={TICKET_STATUS} value={h.status}/>}<span className="text-xs text-ink-500">{h.kind}</span></div>{h.note && <div>{h.note}</div>}</li>)}</ol></Card>
      </div>
    </>
  );
}
