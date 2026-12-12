import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { PROC_STATUS } from '@/lib/labels';
import { fdatetime } from '@/lib/format';
import { Card, Chip, Empty, Field, PageHeader, StatusBadge, TableWrap } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { reportNeedAction, saveSupplierAction } from './actions';

type O = { id: string; number: string; status: string; need_note: string | null; created_at: string; order_doc_ref: string | null; suppliers: { name: string } | null; procurement_order_items: { qty_requested: number }[]; profiles: { full_name: string } | null };

export default async function ProcurementList({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requirePage('procurement.view');
  const sp = await searchParams;
  const status = sp.status && PROC_STATUS[sp.status] ? sp.status : '';
  const canReport = can(ctx.role, 'stock.request'), canManage = can(ctx.role, 'procurement.manage');
  let q = ctx.sb.from('procurement_orders').select('id,number,status,need_note,created_at,order_doc_ref,suppliers(name),procurement_order_items(qty_requested),profiles:reported_by(full_name)').in('branch_id', ctx.branchIds).order('created_at', { ascending: false }).limit(200);
  if (status) q = q.eq('status', status);
  const list = await run<O[]>('pengadaan', () => q);
  const products = canReport ? await run<{ id: string; name: string; sku: string; tracking: string }[]>('produk pengadaan', () => ctx.sb.from('products').select('id,name,sku,tracking').eq('archived', false).order('name').limit(1000)) : [];
  const suppliers = canManage ? await run<{ id: string; name: string; phone: string | null }[]>('supplier', () => ctx.sb.from('suppliers').select('id,name,phone').eq('active', true).order('name')) : [];
  return (
    <>
      <PageHeader title="Pengadaan Barang" sub="Alur: Sales melapor kebutuhan → PIC mengajukan → CEO/Super Admin menyetujui → pesanan ke supplier → pengiriman → penerimaan Sales → verifikasi PIC → stok tersedia. Stok hanya bertambah setelah verifikasi." />
      {canReport && (
        <Card title={can(ctx.role, 'procurement.manage') ? 'Laporkan kebutuhan / buat pengajuan' : 'Laporkan kebutuhan barang ke PIC'} className="mb-4">
          <ActionForm action={reportNeedAction} className="space-y-3">
            <input type="hidden" name="branch_id" value={ctx.branch?.id ?? ''} />
            <div className="grid gap-2">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[1fr_90px_1fr]">
                  <select className="input" name={`item_product_${i}`} aria-label={`Barang ${i + 1}`} defaultValue=""><option value="">— Barang {i + 1} (opsional) —</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name} [{p.sku}]</option>)}</select>
                  <input className="input" type="number" min={1} name={`item_qty_${i}`} placeholder="Jumlah" aria-label="Jumlah" />
                  <input className="input" name={`item_note_${i}`} placeholder="Catatan (opsional)" maxLength={200} />
                </div>
              ))}
            </div>
            <Field label="Catatan kebutuhan"><input className="input" name="note" maxLength={300} placeholder="mis. stok menipis, permintaan pelanggan" /></Field>
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton>{canManage ? 'Simpan laporan kebutuhan' : 'Kirim laporan ke PIC'}</SubmitButton>
              {canManage && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="submit" value="1" /> Langsung ajukan untuk persetujuan</label>}
            </div>
          </ActionForm>
        </Card>
      )}
      <div className="mb-3 flex flex-wrap gap-2 text-sm no-print">
        <Link className={`chip ${!status ? 'font-semibold' : ''}`} href="/inventory/procurement">Semua</Link>
        {Object.entries(PROC_STATUS).map(([k, [l]]) => <Link key={k} className={`chip ${status === k ? 'font-semibold' : ''}`} href={`/inventory/procurement?status=${k}`}>{l}</Link>)}
      </div>
      {list.length === 0 ? <Empty title="Belum ada pengadaan" /> : (
        <TableWrap><table className="tbl"><thead><tr><th>Nomor</th><th>Status</th><th>Jenis barang</th><th>Supplier / PO</th><th>Pelapor</th><th>Dibuat</th><th /></tr></thead><tbody>
          {list.map((o) => (<tr key={o.id}>
            <td><Chip>{o.number}</Chip></td><td><StatusBadge map={PROC_STATUS} value={o.status} /></td>
            <td>{o.procurement_order_items.length} jenis · {o.procurement_order_items.reduce((a, i) => a + i.qty_requested, 0)} pcs</td>
            <td>{o.suppliers?.name ?? '-'}{o.order_doc_ref ? ` · ${o.order_doc_ref}` : ''}</td><td>{o.profiles?.full_name ?? '-'}</td><td>{fdatetime(o.created_at)}</td>
            <td><Link className="btn-ghost" href={`/inventory/procurement/${o.id}`}>Buka</Link></td>
          </tr>))}
        </tbody></table></TableWrap>
      )}
      {canManage && (
        <Card title="Supplier" className="mt-5">
          <p className="mb-2 text-sm text-ink-500">{suppliers.length ? suppliers.map((s) => s.name + (s.phone ? ` (${s.phone})` : '')).join(' · ') : 'Belum ada supplier.'}</p>
          <ActionForm action={saveSupplierAction} className="grid gap-2 sm:grid-cols-4" resetOnSuccess>
            <input className="input" name="name" placeholder="Nama supplier" required minLength={2} />
            <input className="input" name="contact" placeholder="Kontak (opsional)" />
            <input className="input" name="phone" placeholder="Telepon (opsional)" />
            <SubmitButton className="btn-ghost">Tambah supplier</SubmitButton>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
