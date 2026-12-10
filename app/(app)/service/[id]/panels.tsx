/* eslint-disable @typescript-eslint/no-explicit-any, @next/next/no-img-element */
import Link from 'next/link';
import { fdate, fdatetime, rupiah } from '@/lib/format';
import { EST_STATUS, INVOICE_STATUS, QC_ITEMS, QC_RESULT, DEVICE_ORIGIN, WARRANTY_DECISION } from '@/lib/labels';
import { Badge, Card, Field, StatusBadge, TableWrap } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { RowsEditor } from '@/components/RowsEditor';
import {
  addNoteAction, assignTechnicianAction, cancelTicketAction, classifyTicketAction, confirmNoChargeAction, createEstimateAction, decideWarrantyAction,
  handoverAction, logRepairAction, prepareReturnAction, receiveUnitAction, recordEstimateDecisionAction, saveDiagnosisAction, sendEstimateAction,
  submitQcAction, techStartAction, techStatusAction,
} from '../flow-actions';

export type Flags = { cs: boolean; tech: boolean; cashier: boolean; handover: boolean; admin: boolean };
type P = { t: any; f: Flags };
const Hid = ({ id }: { id: string }) => <input type="hidden" name="id" value={id} />;
const CHECK = [['', 'Belum diperiksa'], ['normal', 'Normal'], ['lecet', 'Lecet / baret'], ['rusak', 'Rusak / retak']] as const;
const closed = (t: any) => ['selesai', 'dibatalkan', 'ditolak'].includes(t.status);

export function PhotoStrip({ photos }: { photos: { path: string; url: string }[] }) {
  if (!photos.length) return null;
  return <div className="mt-2 flex flex-wrap gap-2">{photos.map((p) => <a key={p.path} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="Foto dokumentasi" className="h-20 w-28 rounded border border-ink-300/60 object-cover" /></a>)}</div>;
}
const Note = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-ink-500">{children}</p>;
const money = (n: unknown) => rupiah(Number(n ?? 0));
export const approvedTotal = (estimates: any[]) => estimates.filter((e) => e.status === 'disetujui').reduce((n, e) => n + Number(e.total), 0);

// ============ Ringkasan ============
export function NextStep({ t, f, estimates }: P & { estimates: any[] }) {
  const pendingSend = estimates.some((e) => e.status === 'siap_dikirim');
  const pendingDecision = estimates.some((e) => e.status === 'terkirim');
  const msg: Record<string, [string, string]> = {
    baru: ['CS', 'Periksa pengajuan dan hubungi pelanggan bila ada data yang kurang.'],
    menunggu_verifikasi_cs: ['CS', 'Lengkapi verifikasi (tab Penerimaan) atau proses keluhan sebagai servis.'],
    menunggu_kelengkapan_data: ['CS', 'Menunggu kelengkapan data dari pelanggan.'],
    menunggu_unit_diserahkan: ['CS', 'Menunggu pelanggan membawa laptop. Catat penerimaan di tab Penerimaan begitu unit tiba.'],
    menunggu_teknisi: ['Teknisi', 'Laptop sudah diterima. Teknisi memulai pemeriksaan (gratis).'],
    pemeriksaan_awal: [pendingSend ? 'CS' : 'Teknisi', pendingSend ? 'Estimasi dari teknisi menunggu diperiksa dan dikirim CS (tab Estimasi).' : 'Teknisi mengisi diagnosis, lalu membuat estimasi bila perlu biaya.'],
    menunggu_keputusan_garansi: ['CS', 'CS/admin menetapkan keputusan cakupan garansi berdasarkan rekomendasi teknisi.'],
    menunggu_persetujuan_customer: ['Pelanggan', pendingDecision ? 'Menunggu pelanggan menyetujui/menolak estimasi (portal atau dicatat CS). Pekerjaan berbayar terkunci.' : 'Menunggu persetujuan pelanggan.'],
    sedang_diperbaiki: ['Teknisi', 'Teknisi mencatat perbaikan, lalu mengirim unit ke QC.'],
    menunggu_spare_part: ['Teknisi', 'Menunggu spare part tersedia.'],
    pengujian_hasil: ['Teknisi', 'Pengujian akhir (QC) sedang dilakukan.'],
    siap_diambil: ['Kasir/CS', 'Hubungi pelanggan. Kasir membuat invoice bila ada biaya; bila gratis, CS konfirmasi tanpa tagihan (tab Tagihan).'],
    menunggu_pembayaran: ['Kasir', 'Menunggu pelunasan di kasir.'],
    menunggu_pengambilan: ['CS/Kasir', 'Menunggu pelanggan mengambil laptop. Catat serah terima di tab Tagihan.'],
    estimasi_ditolak: ['CS', 'Estimasi ditolak. Siapkan laptop untuk dikembalikan tanpa biaya diagnosis.'],
    selesai: ['-', 'Tiket selesai.'], dibatalkan: ['-', 'Tiket dibatalkan.'],
  };
  const [who, text] = msg[t.status] ?? ['-', ''];
  return <div className="rounded-md border border-brand/30 bg-brand/5 p-3 text-sm"><b>Tindakan berikutnya ({who}):</b> {text}</div>;
}

export function SummaryActions({ t, f, staff, estimates }: P & { staff: any[]; estimates: any[] }) {
  const techs = staff.filter((s) => s.role === 'technician');
  const early = ['baru', 'menunggu_verifikasi_cs', 'menunggu_kelengkapan_data', 'menunggu_unit_diserahkan', 'menunggu_teknisi', 'pemeriksaan_awal', 'menunggu_keputusan_garansi'].includes(t.status);
  const canClassify = f.cs && t.ticket_type === 'keluhan' && ['baru', 'menunggu_verifikasi_cs', 'menunggu_teknisi'].includes(t.status) && !t.unit_handed_over_at;
  const noCharge = f.cs && t.status === 'siap_diambil' && t.ticket_type === 'klaim_garansi' && approvedTotal(estimates) === 0;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {f.tech && t.status === 'menunggu_teknisi' && <Card title="Mulai pemeriksaan"><ActionForm action={techStartAction}><Hid id={t.id} /><p className="mb-3 text-sm text-ink-500">Pemeriksaan awal dan diagnosis tidak dipungut biaya.</p><SubmitButton>Mulai periksa unit</SubmitButton></ActionForm></Card>}
      {canClassify && <Card title="Proses sebagai servis umum"><ActionForm action={classifyTicketAction} className="space-y-3"><Hid id={t.id} /><Field label="Catatan (opsional)"><input className="input" name="note" maxLength={500} /></Field><SubmitButton>Minta pelanggan membawa laptop</SubmitButton></ActionForm></Card>}
      {f.cs && t.status === 'menunggu_keputusan_garansi' && <Card title="Keputusan cakupan garansi">
        <p className="mb-2 text-xs text-ink-500">Rekomendasi teknisi: <b>{t.warranty_recommendation ? String(t.warranty_recommendation).replace(/_/g, ' ') : 'belum ada'}</b>. Keputusan akhir ada pada CS/admin dan tidak dapat diubah teknisi.</p>
        <ActionForm action={decideWarrantyAction} className="space-y-3"><Hid id={t.id} />
          <Field label="Keputusan"><select className="input" name="decision" defaultValue="ditanggung"><option value="ditanggung">Ditanggung garansi</option><option value="tidak_ditanggung">Tidak ditanggung (tawarkan servis berbayar)</option><option value="menunggu_verifikasi">Tunda, menunggu verifikasi</option></select></Field>
          <Field label="Alasan keputusan"><textarea className="input" name="reason" rows={2} required minLength={5} /></Field>
          <SubmitButton confirm="Simpan keputusan garansi? Keputusan final tidak dapat diubah.">Tetapkan keputusan</SubmitButton></ActionForm></Card>}
      {f.cs && !closed(t) && <Card title="Penugasan teknisi"><ActionForm action={assignTechnicianAction} className="space-y-3"><Hid id={t.id} /><Field label="Teknisi"><select className="input" name="tech" defaultValue={t.assigned_to ?? ''}><option value="">Belum ditentukan</option>{techs.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></Field><SubmitButton>Simpan penugasan</SubmitButton></ActionForm></Card>}
      {noCharge && <Card title="Klaim tanpa tagihan"><ActionForm action={confirmNoChargeAction}><Hid id={t.id} /><p className="mb-3 text-sm text-ink-500">Klaim ditanggung penuh; tidak ada invoice.</p><SubmitButton>Konfirmasi tanpa tagihan</SubmitButton></ActionForm></Card>}
      {f.cs && t.status === 'estimasi_ditolak' && <Card title="Pengembalian laptop"><ActionForm action={prepareReturnAction}><Hid id={t.id} /><p className="mb-3 text-sm text-ink-500">Tidak ada biaya diagnosis awal. Tiket baru ditutup setelah serah terima.</p><SubmitButton>Siapkan untuk dikembalikan</SubmitButton></ActionForm></Card>}
      {f.cs && early && <Card title="Batalkan tiket"><ActionForm action={cancelTicketAction} className="space-y-3"><Hid id={t.id} /><Field label="Alasan"><input className="input" name="reason" required minLength={5} /></Field><SubmitButton className="btn-ghost" confirm="Batalkan tiket ini?">Batalkan tiket</SubmitButton></ActionForm></Card>}
    </div>
  );
}

// ============ Penerimaan ============
export function ReceiptPanel({ t, f, receipt, photos, staff }: P & { receipt: any; photos: any[]; staff: any[] }) {
  const techs = staff.filter((s) => s.role === 'technician');
  const canReceive = f.cs && !receipt && ['servis_berbayar', 'keluhan'].includes(t.ticket_type) && ['menunggu_unit_diserahkan', 'baru', 'menunggu_verifikasi_cs'].includes(t.status);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Penerimaan unit">
        {receipt ? <dl className="space-y-2 text-sm">
          <div><dt className="text-ink-500">Diterima</dt><dd>{fdatetime(receipt.received_at)} oleh {receipt.received_by_name ?? '-'}</dd></div>
          <div><dt className="text-ink-500">Kondisi fisik</dt><dd>{receipt.condition_notes}</dd></div>
          <div><dt className="text-ink-500">Pemeriksaan</dt><dd>{Object.entries(receipt.physical_check ?? {}).map(([k, v]) => `${k}: ${v || 'belum diperiksa'}`).join(' · ') || '-'}</dd></div>
          <div><dt className="text-ink-500">Kelengkapan</dt><dd>{Array.isArray(receipt.accessories) && receipt.accessories.length ? receipt.accessories.join(', ') : 'Tidak ada'}</dd></div>
          {receipt.notes && <div><dt className="text-ink-500">Catatan</dt><dd>{receipt.notes}</dd></div>}
          <PhotoStrip photos={photos} />
        </dl> : <Note>{t.unit_handed_over_at ? 'Unit sudah diterima (lihat pemeriksaan awal klaim).' : 'Laptop belum diterima secara fisik. Teknisi belum boleh memeriksa.'}</Note>}
      </Card>
      {canReceive && <Card title="Catat penerimaan laptop">
        <ActionForm action={receiveUnitAction} className="space-y-3"><Hid id={t.id} />
          <div className="grid grid-cols-2 gap-3">{([['screen', 'Layar'], ['body', 'Casing / bodi'], ['keyboard', 'Keyboard'], ['ports', 'Port']] as const).map(([n, l]) => <Field key={n} label={l}><select className="input" name={n} defaultValue="">{CHECK.map(([v, lb]) => <option key={v} value={v}>{lb}</option>)}</select></Field>)}</div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Merek"><input className="input" name="brand" defaultValue={t.device_brand ?? ''} /></Field><Field label="Model"><input className="input" name="model" defaultValue={t.device_model ?? ''} /></Field>
            <Field label="No. seri"><input className="input font-mono" name="serial" defaultValue={t.device_serial ?? ''} /></Field>
            <Field label="Asal laptop"><select className="input" name="origin" defaultValue={t.device_origin ?? 'pribadi'}><option value="pribadi">Laptop pribadi</option><option value="toko_lain">Toko lain</option><option value="adrian">Adrian Laptop Store</option></select></Field>
          </div>
          <Field label="Kondisi fisik / catatan"><textarea className="input" name="condition_notes" rows={3} required minLength={3} /></Field>
          <Field label="Kelengkapan" hint="Pisahkan dengan koma."><input className="input" name="accessories" /></Field>
          <Field label="Foto (maks. 4, total 4 MB)"><input className="input" type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple /></Field>
          <Field label="Catatan tambahan"><input className="input" name="notes" /></Field>
          <Field label="Teknisi (opsional)"><select className="input" name="assigned_to" defaultValue={t.assigned_to ?? ''}><option value="">Belum ditentukan</option>{techs.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirm" value="yes" required /> Laptop sudah benar-benar diterima secara fisik</label>
          <SubmitButton>Konfirmasi penerimaan</SubmitButton></ActionForm></Card>}
    </div>
  );
}

// ============ Diagnosis ============
export function DiagnosisPanel({ t, f, diagnoses, photosBy }: P & { diagnoses: any[]; photosBy: Record<string, any[]> }) {
  const canWrite = f.tech && ['pemeriksaan_awal', 'sedang_diperbaiki', 'menunggu_spare_part'].includes(t.status);
  const additional = t.status !== 'pemeriksaan_awal';
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        {t.warranty_recommendation && <Card title="Rekomendasi teknisi untuk garansi"><p className="text-sm">{String(t.warranty_recommendation).replace(/_/g, ' ')} <span className="text-ink-500">(rekomendasi; keputusan oleh CS/admin)</span></p></Card>}
        {diagnoses.length === 0 ? <Card><Note>Belum ada diagnosis.</Note></Card> : diagnoses.map((d) => (
          <Card key={d.id} title={`Diagnosis #${d.seq}${d.is_additional ? ' (kerusakan tambahan)' : ''}`}>
            <p className="mb-2 text-xs text-ink-500">{fdatetime(d.created_at)} · {d.author?.full_name ?? '-'}{d.est_days != null ? ` · estimasi ${d.est_days} hari` : ''}</p>
            <p className="text-sm"><b>Hasil pemeriksaan:</b> {d.inspection_result}</p>
            {d.complaint && <p className="mt-1 text-sm"><b>Keluhan awal:</b> {d.complaint}</p>}
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{(d.items ?? []).map((i: any) => <li key={i.id}><b>{i.damage}</b>{i.component ? ` — ${i.component}` : ''}{i.cause ? ` · penyebab: ${i.cause}` : ''}{i.recommendation ? ` · saran: ${i.recommendation}` : ''}</li>)}</ul>
            {d.recommendation && <p className="mt-2 text-sm"><b>Rekomendasi perbaikan:</b> {d.recommendation}</p>}
            {d.customer_summary && <p className="mt-2 text-sm"><b>Ringkasan untuk pelanggan:</b> {d.customer_summary}</p>}
            {d.notes && <p className="mt-2 rounded bg-canvas p-2 text-xs"><b>Catatan teknisi (internal):</b> {d.notes}</p>}
            <PhotoStrip photos={photosBy[d.id] ?? []} />
          </Card>))}
      </div>
      {canWrite && <Card title={additional ? 'Tambah diagnosis (kerusakan tambahan)' : 'Isi diagnosis'}>
        <ActionForm action={saveDiagnosisAction} className="space-y-3" resetOnSuccess><Hid id={t.id} />
          <Field label="Keluhan awal"><textarea className="input" name="complaint" rows={2} defaultValue={additional ? '' : t.description} /></Field>
          <Field label="Hasil pemeriksaan"><textarea className="input" name="inspection_result" rows={3} required minLength={3} /></Field>
          <div><p className="label">Kerusakan yang ditemukan (boleh lebih dari satu)</p>
            <RowsEditor name="items" addLabel="Tambah kerusakan" columns={[{ key: 'damage', label: 'Kerusakan', placeholder: 'Mis. beberapa tombol keyboard mati', grow: true }, { key: 'component', label: 'Komponen' }, { key: 'cause', label: 'Penyebab' }, { key: 'recommendation', label: 'Saran' }]} /></div>
          <div className="grid grid-cols-2 gap-3"><Field label="Estimasi pengerjaan (hari)"><input className="input" type="number" name="est_days" min="0" max="365" /></Field>
            {t.ticket_type === 'klaim_garansi' && !additional && <Field label="Rekomendasi garansi"><select className="input" name="warranty_recommendation" defaultValue=""><option value="">Tanpa rekomendasi</option><option value="ditanggung">Layak ditanggung</option><option value="tidak_ditanggung">Tidak layak ditanggung</option><option value="perlu_pemeriksaan_lanjutan">Perlu pemeriksaan lanjutan</option></select></Field>}</div>
          <Field label="Rekomendasi perbaikan"><textarea className="input" name="recommendation" rows={2} /></Field>
          <Field label="Ringkasan untuk pelanggan" hint="Hanya teks ini yang tampil di portal pelanggan."><textarea className="input" name="customer_summary" rows={2} /></Field>
          <Field label="Catatan teknisi (internal)"><textarea className="input" name="notes" rows={2} /></Field>
          <Field label="Foto dokumentasi (maks. 4, total 4 MB)"><input className="input" type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple /></Field>
          <SubmitButton>Simpan diagnosis</SubmitButton></ActionForm></Card>}
    </div>
  );
}

// ============ Estimasi ============
export function EstimatePanel({ t, f, estimates, diagnoses }: P & { estimates: any[]; diagnoses: any[] }) {
  const hasApproved = estimates.some((e) => e.status === 'disetujui');
  const awalDecided = estimates.some((e) => e.kind === 'awal' && ['disetujui', 'ditolak'].includes(e.status));
  const statusOk = ['pemeriksaan_awal', 'sedang_diperbaiki', 'menunggu_spare_part', 'menunggu_persetujuan_customer'].includes(t.status);
  const basisOk = t.ticket_type === 'servis_berbayar' || t.warranty_decision === 'ditanggung';
  const additional = hasApproved || t.status === 'sedang_diperbaiki' || t.status === 'menunggu_spare_part';
  const canCreate = f.tech && statusOk && basisOk && diagnoses.length > 0 && !(awalDecided && !additional);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        {estimates.length === 0 ? <Card><Note>Belum ada estimasi. Teknisi membuat estimasi setelah diagnosis; CS memeriksa dan mengirimkannya ke pelanggan.</Note></Card> : estimates.map((e) => {
          const dec = Array.isArray(e.decision) ? e.decision[0] : e.decision;
          return (
            <Card key={e.id} title={`Estimasi versi ${e.version} (${e.kind === 'awal' ? 'awal' : 'tambahan'})`} actions={<StatusBadge map={EST_STATUS} value={e.status} />}>
              <p className="mb-2 text-xs text-ink-500">Dibuat {fdatetime(e.created_at)} oleh {e.author?.full_name ?? '-'}{e.est_days != null ? ` · ${e.est_days} hari` : ''}{e.sent_at ? ` · dikirim ${fdatetime(e.sent_at)}` : ''}</p>
              <TableWrap><table className="tbl"><thead><tr><th>Rincian</th><th>Jenis</th><th className="text-right">Jml</th><th className="text-right">Harga</th><th className="text-right">Subtotal</th></tr></thead><tbody>
                {(e.items ?? []).map((i: any) => <tr key={i.id}><td>{i.description}</td><td>{i.kind === 'jasa' ? 'Jasa' : 'Spare part'}</td><td className="text-right">{Number(i.qty)}</td><td className="text-right">{money(i.unit_price)}</td><td className="text-right">{money(i.subtotal)}</td></tr>)}
                <tr><td colSpan={4} className="text-right font-semibold">Total</td><td className="text-right font-semibold">{money(e.total)}</td></tr></tbody></table></TableWrap>
              {e.customer_note && <p className="mt-2 text-sm"><b>Catatan untuk pelanggan:</b> {e.customer_note}</p>}
              {e.tech_note && <p className="mt-2 rounded bg-canvas p-2 text-xs"><b>Catatan teknisi (internal):</b> {e.tech_note}</p>}
              {dec && <p className="mt-2 text-sm"><b>Keputusan pelanggan:</b> {dec.decision === 'setuju' ? 'Setuju' : 'Tolak'} · {money(dec.amount)} · versi {dec.version} · {fdatetime(dec.created_at)} · {dec.decided_via === 'portal' ? 'melalui portal' : 'dicatat CS'}{dec.note ? ` · ${dec.note}` : ''}</p>}
              {f.cs && e.status === 'siap_dikirim' && <ActionForm action={sendEstimateAction} className="mt-3 space-y-2"><Hid id={t.id} /><input type="hidden" name="estimate" value={e.id} /><Field label="Catatan untuk pelanggan (opsional)"><input className="input" name="note" defaultValue={e.customer_note ?? ''} maxLength={1000} /></Field><SubmitButton confirm="Kirim estimasi ini ke portal pelanggan?">Periksa & kirim ke pelanggan</SubmitButton></ActionForm>}
              {f.cs && e.status === 'terkirim' && <ActionForm action={recordEstimateDecisionAction} className="mt-3 space-y-2 border-t border-ink-300/60 pt-3"><Hid id={t.id} /><input type="hidden" name="estimate" value={e.id} />
                <p className="text-xs text-ink-500">Pelanggan memberi keputusan langsung di toko / telepon? Catat di sini.</p>
                <Field label="Keputusan"><select className="input" name="decision" defaultValue="setuju"><option value="setuju">Pelanggan menyetujui</option><option value="tolak">Pelanggan menolak</option></select></Field>
                <Field label="Siapa & bagaimana (bukti)"><input className="input" name="note" required minLength={3} placeholder="Mis. disetujui langsung oleh pemilik di toko" /></Field><SubmitButton confirm="Simpan keputusan pelanggan?">Catat keputusan</SubmitButton></ActionForm>}
            </Card>);
        })}
      </div>
      {canCreate && <Card title={additional ? 'Buat estimasi tambahan' : 'Buat estimasi biaya'}>
        <p className="mb-2 text-xs text-ink-500">Estimasi ini diperiksa dan dikirim oleh Customer Service. Pekerjaan berbayar baru dimulai setelah pelanggan menyetujui. Estimasi sebelumnya tetap tersimpan.</p>
        <ActionForm action={createEstimateAction} className="space-y-3"><Hid id={t.id} /><input type="hidden" name="additional" value={additional ? 'yes' : 'no'} />
          <RowsEditor name="items" showTotal addLabel="Tambah rincian" columns={[
            { key: 'kind', label: 'Jenis', type: 'select', options: [{ value: 'jasa', label: 'Jasa' }, { value: 'sparepart', label: 'Spare part' }] },
            { key: 'description', label: 'Rincian', grow: true }, { key: 'qty', label: 'Jumlah', type: 'number', step: '1', min: '1' }, { key: 'unit_price', label: 'Harga satuan', type: 'number', step: '1000', min: '0' }]}
            initial={[{ kind: 'jasa', description: '', qty: '1', unit_price: '' }]} />
          <Field label="Estimasi waktu (hari)"><input className="input" type="number" name="est_days" min="0" max="365" /></Field>
          <Field label="Catatan untuk pelanggan"><textarea className="input" name="customer_note" rows={2} /></Field>
          <Field label="Catatan internal"><textarea className="input" name="note" rows={2} /></Field>
          <SubmitButton>Kirim ke Customer Service</SubmitButton></ActionForm></Card>}
    </div>
  );
}

// ============ Perbaikan ============
export function RepairPanel({ t, f, repairs, photosBy, pending }: P & { repairs: any[]; photosBy: Record<string, any[]>; pending: boolean }) {
  const canLog = f.tech && t.status === 'sedang_diperbaiki' && !pending;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        {pending && <Card><p className="text-sm text-warn">Pekerjaan dikunci: ada estimasi yang menunggu pengiriman atau persetujuan pelanggan.</p></Card>}
        {repairs.length === 0 ? <Card><Note>Belum ada catatan perbaikan.</Note></Card> : repairs.map((r) => (
          <Card key={r.id} title={r.action}>
            <p className="mb-2 text-xs text-ink-500">{fdatetime(r.created_at)} · {r.author?.full_name ?? '-'}{r.started_at ? ` · mulai ${fdatetime(r.started_at)}` : ''}{r.finished_at ? ` · selesai ${fdatetime(r.finished_at)}` : ''}</p>
            {r.result && <p className="text-sm"><b>Hasil:</b> {r.result}</p>}{r.obstacles && <p className="text-sm"><b>Kendala:</b> {r.obstacles}</p>}
            {(r.parts ?? []).length > 0 && <p className="mt-1 text-sm"><b>Spare part:</b> {(r.parts as any[]).map((p) => `${p.part_name} ×${Number(p.qty)}`).join(', ')}</p>}
            <PhotoStrip photos={photosBy[r.id] ?? []} /></Card>))}
      </div>
      <div className="space-y-4">
        {canLog && <Card title="Catat perbaikan"><ActionForm action={logRepairAction} className="space-y-3" resetOnSuccess><Hid id={t.id} />
          <Field label="Tindakan perbaikan"><textarea className="input" name="action" rows={2} required minLength={3} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Waktu mulai"><input className="input" type="datetime-local" name="started_at" /></Field><Field label="Waktu selesai"><input className="input" type="datetime-local" name="finished_at" /></Field></div>
          <div><p className="label">Spare part digunakan</p><RowsEditor name="parts" addLabel="Tambah spare part" columns={[{ key: 'part_name', label: 'Nama komponen', grow: true }, { key: 'qty', label: 'Jumlah', type: 'number', step: '1', min: '1' }, { key: 'note', label: 'Catatan' }]} initial={[{ part_name: '', qty: '1', note: '' }]} /></div>
          <Field label="Hasil pekerjaan"><input className="input" name="result" /></Field><Field label="Kendala"><input className="input" name="obstacles" /></Field>
          <Field label="Foto (maks. 4, total 4 MB)"><input className="input" type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple /></Field>
          <SubmitButton>Simpan catatan perbaikan</SubmitButton></ActionForm></Card>}
        {f.tech && t.status === 'sedang_diperbaiki' && !pending && <Card title="Status pekerjaan">
          <ActionForm action={techStatusAction} className="space-y-2"><Hid id={t.id} /><input type="hidden" name="to" value="menunggu_spare_part" /><Field label="Tunda: menunggu spare part"><input className="input" name="note" required minLength={3} placeholder="Komponen yang ditunggu" /></Field><SubmitButton className="btn-ghost">Tandai menunggu spare part</SubmitButton></ActionForm>
          <ActionForm action={techStatusAction} className="mt-3 border-t border-ink-300/60 pt-3"><Hid id={t.id} /><input type="hidden" name="to" value="pengujian_hasil" /><SubmitButton confirm="Kirim unit ke pengujian akhir (QC)?">Perbaikan selesai, kirim ke QC</SubmitButton></ActionForm></Card>}
        {f.tech && t.status === 'menunggu_spare_part' && !pending && <Card title="Spare part tersedia"><ActionForm action={techStatusAction}><Hid id={t.id} /><input type="hidden" name="to" value="sedang_diperbaiki" /><SubmitButton>Lanjutkan perbaikan</SubmitButton></ActionForm></Card>}
      </div>
    </div>
  );
}

// ============ QC ============
export function QcPanel({ t, f, runs }: P & { runs: any[] }) {
  const canQc = f.tech && t.status === 'pengujian_hasil';
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        {runs.length === 0 ? <Card><Note>Belum ada hasil QC.</Note></Card> : runs.map((r) => (
          <Card key={r.id} title={`QC #${r.run_no}`} actions={<StatusBadge map={QC_RESULT} value={r.result} />}>
            <p className="mb-2 text-xs text-ink-500">{fdatetime(r.created_at)} · {r.author?.full_name ?? '-'}</p>
            <ul className="space-y-1 text-sm">{(r.items ?? []).map((i: any) => <li key={i.id} className="flex items-center justify-between gap-2"><span>{i.label}</span><StatusBadge map={QC_RESULT} value={i.result} /></li>)}</ul>
            {r.exception_reason && <p className="mt-2 text-sm text-warn">Pengecualian disetujui admin: {r.exception_reason}</p>}{r.notes && <p className="mt-2 text-sm">{r.notes}</p>}
          </Card>))}
      </div>
      {canQc && <Card title="Checklist QC"><ActionForm action={submitQcAction} className="space-y-2"><Hid id={t.id} />
        {QC_ITEMS.map((i) => <div key={i.key} className="flex items-center justify-between gap-2 text-sm"><span>{i.label}</span><select className="input w-36" name={`qc_${i.key}`} defaultValue="lulus"><option value="lulus">Lulus</option><option value="tidak_lulus">Tidak lulus</option><option value="tidak_diuji">Tidak diuji</option></select></div>)}
        <Field label="Catatan QC"><textarea className="input" name="notes" rows={2} /></Field>
        {f.admin && <Field label="Pengecualian (khusus admin)" hint="Isi alasan hanya jika laptop tetap diluluskan meski ada item gagal."><input className="input" name="exception" /></Field>}
        <p className="text-xs text-ink-500">Item &ldquo;menyala&rdquo; dan &ldquo;keluhan utama teratasi&rdquo; wajib lulus. Jika gagal, tiket kembali ke perbaikan.</p>
        <SubmitButton>Simpan hasil QC</SubmitButton></ActionForm></Card>}
    </div>
  );
}

// ============ Tagihan & serah terima ============
export function BillingPanel({ t, f, estimates, invoices, handover }: P & { estimates: any[]; invoices: any[]; handover: any }) {
  const total = approvedTotal(estimates);
  const inv = invoices.find((i) => i.status !== 'dibatalkan');
  const paid = inv ? (inv.payments ?? []).filter((p: any) => p.status === 'aktif').reduce((n: number, p: any) => n + Number(p.amount), 0) : 0;
  const canHandover = f.handover && (t.status === 'menunggu_pengambilan' || (f.admin && t.status === 'menunggu_pembayaran'));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Tagihan">
        <dl className="space-y-2 text-sm">
          <div><dt className="text-ink-500">Total biaya disetujui pelanggan</dt><dd className="font-semibold">{money(total)}</dd></div>
          {t.ticket_type === 'servis_berbayar' && t.converted_from === 'klaim_garansi' && <div><dt className="text-ink-500">Riwayat jenis layanan</dt><dd>Dikonversi dari klaim garansi (tidak ditanggung)</dd></div>}
          {inv ? <>
            <div><dt className="text-ink-500">Invoice</dt><dd><Link className="text-brand underline" href={`/cashier/${inv.id}`}>{inv.invoice_no}</Link> <StatusBadge map={INVOICE_STATUS} value={inv.status} /></dd></div>
            <div><dt className="text-ink-500">Dibayar / sisa</dt><dd>{money(paid)} / {money(Number(inv.total) - paid)}</dd></div></> : <p className="text-ink-500">{total > 0 ? (t.status === 'siap_diambil' ? 'Siap ditagihkan. Kasir membuat invoice dari menu Penagihan.' : 'Invoice dibuat kasir setelah pekerjaan selesai dan lolos QC.') : 'Tidak ada tagihan untuk pelanggan.'}</p>}
        </dl>
        {f.cashier && t.status === 'siap_diambil' && total > 0 && !inv && <Link className="btn-primary mt-3 inline-block" href="/cashier">Ke menu Penagihan</Link>}
      </Card>
      <Card title="Serah terima laptop">
        {handover ? <p className="text-sm">Diserahkan {fdatetime(handover.handed_over_at)} kepada <b>{handover.received_by_name}</b> oleh {handover.officer?.full_name ?? '-'}.{handover.payment_waiver_reason ? ` Tagihan dibebaskan: ${handover.payment_waiver_reason}` : ''}</p>
          : canHandover ? <ActionForm action={handoverAction} className="space-y-3"><Hid id={t.id} />
            {t.status === 'menunggu_pembayaran' && <p className="rounded bg-warn-soft p-2 text-xs text-warn">Tagihan belum lunas. Hanya admin yang dapat menyerahkan dengan otorisasi pembebasan.</p>}
            <Field label="Nama penerima"><input className="input" name="received_by" required minLength={2} defaultValue={t.customers?.name ?? ''} /></Field>
            <Field label="Catatan"><input className="input" name="note" /></Field>
            {t.status === 'menunggu_pembayaran' && <Field label="Alasan pembebasan tagihan"><input className="input" name="waiver" required minLength={5} /></Field>}
            <SubmitButton confirm="Serahkan laptop kepada pelanggan dan tutup tiket?">Serahkan laptop</SubmitButton></ActionForm>
          : <Note>{['siap_diambil', 'menunggu_pembayaran'].includes(t.status) ? 'Serah terima dapat dilakukan setelah tagihan lunas atau dikonfirmasi tanpa tagihan.' : t.status === 'estimasi_ditolak' ? 'Siapkan pengembalian dulu (tab Ringkasan).' : 'Belum waktunya serah terima.'}</Note>}
      </Card>
    </div>
  );
}

// ============ Riwayat ============
const KIND: Record<string, string> = { status: 'Status', tindakan: 'Tindakan', komunikasi: 'Ke pelanggan', catatan: 'Catatan internal', penerimaan: 'Penerimaan', diagnosis: 'Diagnosis', estimasi: 'Estimasi', persetujuan: 'Persetujuan', garansi: 'Garansi', konversi: 'Perubahan layanan', qc: 'QC', pembayaran: 'Pembayaran', serah_terima: 'Serah terima' };
export function HistoryPanel({ t, f, hist }: P & { hist: any[] }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Riwayat aktivitas" className="lg:col-span-2">
        <ol className="space-y-3 text-sm">{hist.map((h) => <li key={h.id} className="border-l-2 border-brand pl-3">
          <div className="flex flex-wrap items-center gap-2"><span className="text-ink-500">{fdatetime(h.created_at)}</span><span>{h.profiles?.full_name ?? 'Sistem / pelanggan'}</span><Badge tone={h.kind === 'komunikasi' ? 'info' : h.kind === 'catatan' ? 'warn' : 'mute'}>{KIND[h.kind] ?? h.kind}</Badge></div>
          {h.note && <p className="mt-0.5">{h.note}</p>}</li>)}</ol>
      </Card>
      {!closed(t) && (f.cs || f.tech) && <Card title="Tambah catatan"><ActionForm action={addNoteAction} className="space-y-3" resetOnSuccess><Hid id={t.id} />
        <Field label="Jenis"><select className="input" name="kind" defaultValue="catatan"><option value="catatan">Catatan internal (tidak terlihat pelanggan)</option>{f.cs && <option value="komunikasi">Pesan untuk pelanggan (tampil di portal)</option>}</select></Field>
        <Field label="Isi"><textarea className="input" name="note" rows={3} required minLength={3} /></Field><SubmitButton>Simpan</SubmitButton></ActionForm></Card>}
    </div>
  );
}

export { DEVICE_ORIGIN, WARRANTY_DECISION, fdate };
