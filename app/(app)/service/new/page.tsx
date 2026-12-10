import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { TICKET_CATEGORIES } from '@/lib/labels';
import { Card, Field, PageHeader, one } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { createWalkinAction } from '../flow-actions';

const CHECK = [['', 'Belum diperiksa'], ['normal', 'Normal'], ['lecet', 'Lecet / baret'], ['rusak', 'Rusak / retak']] as const;
const Sel = ({ name, label }: { name: string; label: string }) => <Field label={label}><select className="input" name={name} defaultValue="">{CHECK.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>;

export default async function NewTicket({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePage('service.create');
  const sp = await searchParams;
  const techs = await run<{ id: string; full_name: string }[]>('teknisi', () => ctx.sb.from('profiles').select('id,full_name').eq('role', 'technician').eq('active', true).order('full_name'));
  return (
    <>
      <PageHeader title="Penerimaan langsung (walk-in)" sub="Pelanggan datang membawa laptop. Tidak perlu pengajuan online lebih dulu. Pemeriksaan awal dan diagnosis teknisi gratis." actions={<Link className="btn-ghost" href="/service">Kembali</Link>} />
      <ActionForm action={createWalkinAction} className="grid max-w-5xl gap-4 lg:grid-cols-2">
        <input type="hidden" name="branch_id" value={ctx.branch?.id ?? ''} />
        <Card title="1. Jenis layanan & pelanggan">
          <div className="space-y-3">
            <Field label="Jenis layanan"><select className="input" name="type" defaultValue="servis_berbayar"><option value="servis_berbayar">Servis umum (laptop toko lain / pribadi / garansi habis)</option><option value="klaim_garansi">Klaim garansi laptop Adrian Laptop Store</option></select></Field>
            <Field label="Nama pelanggan"><input className="input" name="customer_name" required minLength={2} /></Field>
            <Field label="Telepon"><input className="input" name="customer_phone" inputMode="tel" required minLength={8} /></Field>
            <Field label="Alamat (opsional)"><input className="input" name="customer_address" /></Field>
          </div>
        </Card>
        <Card title="2. Laptop & keluhan">
          <div className="space-y-3">
            <Field label="Nomor seri / kode unit toko" hint="Wajib untuk klaim garansi. Untuk servis umum isi bila laptop dibeli di Adrian Laptop Store."><input className="input font-mono" name="unit_ref" defaultValue={one(sp.unit)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Asal laptop" hint="Bila tanpa kode unit"><select className="input" name="origin" defaultValue="toko_lain"><option value="toko_lain">Toko lain</option><option value="pribadi">Laptop pribadi</option></select></Field>
              <Field label="Merek"><input className="input" name="brand" /></Field>
              <Field label="Model"><input className="input" name="model" /></Field>
              <Field label="No. seri"><input className="input font-mono" name="serial" /></Field>
            </div>
            <Field label="Jenis keluhan"><select className="input" name="category" required defaultValue=""><option value="" disabled>Pilih…</option>{TICKET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Keluhan pelanggan"><textarea className="input" name="description" rows={3} required minLength={3} /></Field>
            <Field label="Wawancara & dugaan awal CS (opsional)" hint="Riwayat kerusakan dan dugaan penyebab. Bukan diagnosis teknisi; estimasi dibuat di tab Estimasi setelah tiket dibuat."><textarea className="input" name="cs_assessment" rows={2} /></Field>
          </div>
        </Card>
        <Card title="3. Kondisi saat diterima (servis umum)" className="lg:col-span-2">
          <p className="mb-3 text-xs text-ink-500">Untuk klaim garansi, pemeriksaan fisik dan verifikasi nota diisi pada halaman tiket setelah dibuat.</p>
          <div className="grid gap-3 sm:grid-cols-4"><Sel name="screen" label="Layar" /><Sel name="body" label="Casing / bodi" /><Sel name="keyboard" label="Keyboard" /><Sel name="ports" label="Port" /></div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Kondisi fisik / catatan"><textarea className="input" name="condition_notes" rows={3} placeholder="Contoh: casing lecet di sudut kiri, layar bergaris." /></Field>
            <div className="space-y-3">
              <Field label="Kelengkapan" hint="Pisahkan dengan koma: charger, tas, mouse."><input className="input" name="accessories" /></Field>
              <Field label="Foto kondisi (maks. 4, total 4 MB)"><input className="input" type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple /></Field>
              <Field label="Teknisi (opsional)"><select className="input" name="assigned_to" defaultValue=""><option value="">Belum ditentukan</option>{techs.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select></Field>
            </div>
          </div>
        </Card>
        <div className="lg:col-span-2"><SubmitButton>Terima laptop & buat tiket</SubmitButton></div>
      </ActionForm>
    </>
  );
}
