/* eslint-disable @typescript-eslint/no-explicit-any */
import { fdatetime } from '@/lib/format';
import { Card, Field } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { recordClaimIntakeAction, rejectClaimIntakeAction } from '../actions';

const CHECK_OPTIONS = [{ value: 'normal', label: 'Tidak terlihat kerusakan' }, { value: 'ada_kerusakan', label: 'Terlihat kerusakan' }, { value: 'tidak_diperiksa', label: 'Belum diperiksa' }];

/** Verifikasi nota, identitas, dan pemeriksaan fisik awal untuk klaim garansi (alur lama dipertahankan). */
export function ClaimIntake({ t, intake, verify, claimClosed, technicians }: { t: any; intake: any; verify: boolean; claimClosed: boolean; technicians: { id: string; full_name: string }[] }) {
  const physical = intake?.physical_check ?? {};
  return (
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
  );
}
