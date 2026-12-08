import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { requestPurchaseLinkAction, createWarrantyClaimAction } from './actions';

export const metadata = { title: 'Garansi Saya' };
type Warranty = {
  warranty_id: string | null; unit_id: string; asset_code: string; serial_number: string | null;
  product_name: string; invoice_no: string; sold_at: string; start_date: string | null;
  end_date: string | null; warranty_state: string; sale_id: string;
};
type LinkRequest = { id: string; invoice_no: string; status: string; created_at: string; reviewer_note: string | null };
const date = (v: string | null) => v ? new Date(`${v.slice(0,10)}T00:00:00`).toLocaleDateString('id-ID', { day:'numeric', month:'long', year:'numeric' }) : 'Belum tersedia';

export default async function CustomerWarrantyPage() {
  const sb = await createClient();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect('/customer/login');
  const { data: account } = await sb.from('customer_accounts').select('user_id').eq('user_id', auth.user.id).maybeSingle();
  if (!account) redirect('/customer/login?e=notcustomer');
  const [{ data: warranties, error }, { data: requests }] = await Promise.all([
    sb.rpc('customer_warranty_list'), sb.rpc('customer_purchase_link_status'),
  ]);
  if (error) throw new Error('Data garansi belum dapat dimuat. Pastikan migrasi garansi customer sudah dijalankan.');
  const rows = (warranties ?? []) as Warranty[];
  const linkRows = (requests ?? []) as LinkRequest[];
  return (
    <main className="min-h-screen bg-canvas">
      <header className="border-b border-ink-300/60 bg-white"><div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-4"><div><p className="font-semibold">Adrian Laptop Store</p><p className="text-xs text-ink-500">Portal Customer · Garansi Saya</p></div><Link className="btn-ghost" href="/customer">Kembali ke dashboard</Link></div></header>
      <div className="mx-auto max-w-5xl px-5 py-8">
        <h1 className="text-2xl font-semibold">Garansi Saya</h1>
        <p className="mt-1 text-sm text-ink-500">Lihat laptop yang terhubung dengan akun dan periksa masa berlaku garansi toko.</p>
        <div className="mt-6 space-y-4">
          {rows.length === 0 ? <section className="rounded-lg border border-dashed border-ink-300 bg-white p-7 text-center"><h2 className="font-semibold">Belum ada laptop yang terhubung</h2><p className="mt-1 text-sm text-ink-500">Jika pernah membeli laptop di Adrian Laptop Store, ajukan penghubungan pembelian menggunakan nomor invoice pada nota.</p></section> : rows.map((w) => {
            const active = w.warranty_state === 'aktif';
            const stateLabel = w.warranty_state === 'aktif' ? 'Garansi Aktif' : w.warranty_state === 'berakhir' ? 'Garansi Berakhir' : w.warranty_state === 'dibatalkan' ? 'Garansi Dibatalkan' : 'Belum Diverifikasi';
            return <section key={`${w.unit_id}-${w.warranty_id ?? 'none'}`} className="rounded-lg border border-ink-300/60 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs text-ink-500">{w.invoice_no}</p><h2 className="mt-1 text-lg font-semibold">{w.product_name}</h2><p className="mt-1 text-sm text-ink-500">Kode unit: {w.asset_code}{w.serial_number ? ` · SN ${w.serial_number}` : ''}</p></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${active ? 'bg-ok-soft text-ok' : 'bg-warn-soft text-warn'}`}>{stateLabel}</span></div>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3"><div><dt className="text-ink-500">Tanggal pembelian</dt><dd className="mt-1 font-medium">{date(w.sold_at)}</dd></div><div><dt className="text-ink-500">Garansi mulai</dt><dd className="mt-1 font-medium">{date(w.start_date)}</dd></div><div><dt className="text-ink-500">Garansi berakhir</dt><dd className="mt-1 font-medium">{date(w.end_date)}</dd></div></dl>
              {active ? <details className="mt-5 rounded-lg border border-ink-300/60 p-4"><summary className="cursor-pointer font-medium text-brand">Ajukan klaim garansi</summary><p className="mt-2 text-sm text-ink-500">Pengajuan online belum berarti klaim disetujui. Anda wajib membawa laptop dan bukti pembelian ke toko untuk verifikasi administrasi serta pemeriksaan fisik.</p><ActionForm action={createWarrantyClaimAction} className="mt-4 space-y-3"><input type="hidden" name="unit_id" value={w.unit_id}/><label className="block"><span className="label">Jenis masalah</span><select className="input" name="category" required defaultValue=""><option value="" disabled>Pilih masalah</option>{['Tidak menyala','Layar bermasalah','Baterai / charger','Keyboard / touchpad','Performa lambat','Software / OS','Kerusakan fisik','Lainnya'].map((x) => <option key={x}>{x}</option>)}</select></label><label className="block"><span className="label">Kronologi kerusakan</span><textarea className="input" name="description" rows={3} minLength={5} maxLength={2000} placeholder="Jelaskan gejala, kapan mulai terjadi, dan kondisi saat masalah muncul..." required/></label><SubmitButton>Kirim pengajuan klaim</SubmitButton></ActionForm></details> : <p className="mt-4 text-sm text-ink-500">Klaim garansi toko online tidak tersedia karena masa garansi tidak aktif atau belum terverifikasi. Anda tetap dapat menghubungi Customer Service untuk layanan servis.</p>}
            </section>;
          })}
        </div>
        <section className="mt-8 rounded-lg border border-ink-300/60 bg-white p-5">
          <h2 className="font-semibold">Hubungkan pembelian sebelumnya</h2>
          <p className="mt-1 text-sm text-ink-500">Gunakan data pada nota pembelian. Customer Service akan mencocokkan invoice, identitas pembeli, dan data transaksi sebelum laptop muncul di halaman ini. Jika nota hilang, hubungi Customer Service agar transaksi dapat dicari melalui data pembelian yang tersedia di toko.</p>
          <ActionForm action={requestPurchaseLinkAction} className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block"><span className="label">Nomor invoice / nota</span><input className="input font-mono" name="invoice_no" placeholder="INV-..." required/></label>
            <label className="block"><span className="label">Nama pembeli pada nota</span><input className="input" name="buyer_name" required/></label>
            <label className="block"><span className="label">Nomor telepon saat pembelian</span><input className="input" name="buyer_phone" type="tel" required/></label>
            <label className="block"><span className="label">Catatan tambahan (opsional)</span><input className="input" name="note" placeholder="Informasi tambahan untuk CS"/></label>
            <div className="sm:col-span-2"><SubmitButton>Kirim permintaan verifikasi</SubmitButton></div>
          </ActionForm>
          {linkRows.length > 0 && <div className="mt-5"><h3 className="text-sm font-semibold">Riwayat permintaan penghubungan</h3><div className="mt-2 space-y-2">{linkRows.map((r) => <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-canvas p-3 text-sm"><div><span className="font-mono">{r.invoice_no}</span><p className="text-xs text-ink-500">{date(r.created_at)}</p>{r.reviewer_note && <p className="mt-1 text-xs text-bad">Catatan CS: {r.reviewer_note}</p>}</div><span className={`rounded-full px-2.5 py-1 text-xs ${r.status === 'disetujui' ? 'bg-ok-soft text-ok' : r.status === 'ditolak' ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn'}`}>{r.status === 'disetujui' ? 'Disetujui' : r.status === 'ditolak' ? 'Ditolak' : 'Menunggu verifikasi'}</span></div>)}</div></div>}
        </section>
      </div>
    </main>
  );
}
