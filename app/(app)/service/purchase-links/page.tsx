import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { Empty, PageHeader } from '@/components/ui';
import { decidePurchaseLinkAction } from '../actions';

export const metadata = { title: 'Verifikasi Pembelian Customer' };
type Row = { id: string; invoice_no: string; buyer_name_input: string; buyer_phone_input: string; customer_note: string | null; status: string; created_at: string; user_name: string | null; user_phone: string | null; sale_id: string | null; sale_customer_name: string | null; sale_customer_phone: string | null; sale_branch_name: string | null };
export default async function PurchaseLinkQueuePage() {
  const ctx = await requirePage('service.verify');
  const rows = await run<Row[]>('antrean verifikasi pembelian customer', () => ctx.sb.rpc('staff_purchase_link_queue'));
  return <>
    <PageHeader title="Verifikasi pembelian customer" sub="Periksa nota dan identitas pembeli sebelum menghubungkan transaksi dengan akun customer." actions={<Link href="/service" className="btn-ghost">Kembali ke Customer Service</Link>}/>
    {rows.length === 0 ? <Empty title="Tidak ada permintaan menunggu verifikasi" hint="Permintaan penghubungan invoice dari customer akan muncul di halaman ini."/> : <div className="space-y-4">{rows.map((r) => <section key={r.id} className="rounded-lg border border-ink-300/60 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs text-ink-500">Permintaan {new Date(r.created_at).toLocaleString('id-ID')}</p><h2 className="mt-1 font-mono text-lg font-semibold">{r.invoice_no}</h2></div><span className="rounded-full bg-warn-soft px-3 py-1 text-xs font-medium text-warn">Menunggu verifikasi</span></div>
      <div className="mt-4 grid gap-4 text-sm md:grid-cols-2"><div className="rounded-md bg-canvas p-3"><p className="mb-2 font-semibold">Data yang dikirim customer</p><p>Nama: <b>{r.buyer_name_input}</b></p><p>Telepon: <b>{r.buyer_phone_input}</b></p><p>Akun customer: {r.user_name ?? '-'} ({r.user_phone ?? '-'})</p>{r.customer_note && <p className="mt-2">Catatan: {r.customer_note}</p>}</div><div className="rounded-md bg-canvas p-3"><p className="mb-2 font-semibold">Data transaksi POS</p><p>Invoice ditemukan: <b>{r.sale_id ? 'Ya' : 'Tidak'}</b></p><p>Nama pada transaksi: <b>{r.sale_customer_name ?? '-'}</b></p><p>Telepon transaksi: <b>{r.sale_customer_phone ?? '-'}</b></p><p>Cabang: {r.sale_branch_name ?? '-'}</p></div></div>
      <p className="mt-3 text-xs text-ink-500">Sebelum menyetujui, cocokkan nota asli dan identitas pembeli secara langsung atau melalui prosedur verifikasi toko. Jangan menyetujui hanya berdasarkan kecocokan nomor telepon.</p>
      <div className="mt-4 grid gap-3 lg:grid-cols-2"><ActionForm action={decidePurchaseLinkAction} className="rounded-md border border-ok/30 p-3"><input type="hidden" name="id" value={r.id}/><input type="hidden" name="decision" value="approve"/><label className="block"><span className="label">Catatan verifikasi dan dasar persetujuan</span><textarea className="input" name="note" rows={2} placeholder="Contoh: Nota asli dan identitas pembeli telah dicocokkan." required minLength={5}/></label><div className="mt-2"><SubmitButton className="btn-primary">Setujui dan hubungkan pembelian</SubmitButton></div></ActionForm><ActionForm action={decidePurchaseLinkAction} className="rounded-md border border-bad/30 p-3"><input type="hidden" name="id" value={r.id}/><input type="hidden" name="decision" value="reject"/><label className="block"><span className="label">Alasan penolakan</span><textarea className="input" name="note" rows={2} placeholder="Jelaskan alasan data tidak dapat diverifikasi." required minLength={5}/></label><div className="mt-2"><SubmitButton className="btn-danger" confirm="Tolak permintaan penghubungan pembelian ini?">Tolak permintaan</SubmitButton></div></ActionForm></div>
    </section>)}</div>}
  </>;
}
