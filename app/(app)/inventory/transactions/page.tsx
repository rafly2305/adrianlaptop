import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { CONDITION, ISSUE_REASONS } from '@/lib/labels';
import { fdatetime, nf, ymdWIB } from '@/lib/format';
import { Card, Chip, Empty, Field, PageHeader, TableWrap, one } from '@/components/ui';
import { Tabs } from '@/components/Tabs';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { receiveBulkAction } from '../actions';
import { issueStockAction, receiveGoodsQtyAction, receiveGoodsUnitAction } from '../stock-actions';

/**
 * Transaksi Stok — gabungan Barang Masuk (/inventory/receive) dan Barang Keluar (/inventory/issue).
 * Dua tab, masing-masing dengan form & validasi sendiri. Server action yang dipanggil TIDAK diubah:
 * keduanya memanggil fungsi database (receive_goods / issue_stock) yang menambah/mengurangi saldo dan menulis
 * stock_movements dalam satu transaksi — jadi stok diperbarui otomatis dan tidak terhitung dua kali.
 */
const TABS = [['masuk', 'Barang Masuk'], ['keluar', 'Barang Keluar']] as const;

type MIn = { id: string; created_at: string; qty: number; reason: string | null; ref_no: string | null; supplier: string | null; note: string | null; products: { name: string } | null; branches: { name: string } | null; profiles: { full_name: string } | null; inventory_units: { internal_asset_code: string } | null };
type U = { id: string; product_id: string; internal_asset_code: string; serial_number: string | null; products: { name: string } | null };
type B = { product_id: string; qty: number; products: { name: string; sku: string } | null };
type MOut = { id: string; created_at: string; qty: number; reason: string | null; ref_no: string | null; note: string | null; products: { name: string } | null; branches: { name: string } | null; profiles: { full_name: string } | null };

export default async function Transactions({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePage('inventory.write');
  const sp = await searchParams;
  const tab = (TABS.find(([k]) => k === one(sp.tab))?.[0]) ?? 'masuk';

  return (
    <>
      <PageHeader title="Transaksi Stok" sub="Catat barang masuk dan barang keluar. Setiap transaksi memperbarui stok otomatis dan tercatat di riwayat pergerakan stok."
        actions={<Link className="btn-ghost" href={`/inventory/monitoring?tab=riwayat&type=${tab === 'masuk' ? 'receive' : 'issue'}`}>Lihat di riwayat pergerakan</Link>} />
      <Tabs tabs={TABS} active={tab} basePath="/inventory/transactions" label="Jenis transaksi stok" />
      {tab === 'masuk' ? <ReceiveTab ctx={ctx} /> : <IssueTab ctx={ctx} />}
    </>
  );
}

type Ctx = Awaited<ReturnType<typeof requirePage>>;

async function ReceiveTab({ ctx }: { ctx: Ctx }) {
  const [prods, recent] = await Promise.all([
    run<{ id: string; sku: string; name: string; tracking: string }[]>('produk', () => ctx.sb.from('products').select('id,sku,name,tracking').eq('archived', false).order('sku').limit(1000)),
    run<MIn[]>('riwayat masuk', () => ctx.sb.from('stock_movements').select('id,created_at,qty,reason,ref_no,supplier,note,products(name),branches(name),profiles:actor_id(full_name),inventory_units(internal_asset_code)').eq('type', 'receive').in('branch_id', ctx.branchIds).order('created_at', { ascending: false }).limit(20)),
  ]);
  const ser = prods.filter((p) => p.tracking === 'serialized'), qty = prods.filter((p) => p.tracking === 'quantity');
  const def = ctx.branch?.id ?? '';
  const Branch = () => (<Field label="Lokasi penerimaan"><input type="hidden" name="branch_id" value={def} /><div className="input bg-canvas text-ink-500" aria-readonly>{ctx.branch?.name ?? 'Cidodol'}</div></Field>);
  const Cond = () => (<Field label="Kondisi"><select className="input" name="condition" defaultValue="belum_diperiksa">{Object.entries(CONDITION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>);
  return (
    <>
      <p className="mb-4 text-sm text-ink-500">Barang masuk menambah stok. Setiap unit berseri mendapat kode internal otomatis. Kosongkan nomor seri bila belum diketahui — jangan diisi dengan nomor karangan.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Terima 1 unit berseri">
          <ActionForm action={receiveGoodsUnitAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
            <Field label="Produk" className="sm:col-span-2"><select className="input" name="product_id" required defaultValue=""><option value="" disabled>Pilih produk…</option>{ser.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></Field>
            <Branch /><Cond />
            <Field label="Nomor seri pabrikan"><input className="input font-mono" name="serial" maxLength={80} /></Field>
            <Field label="Tanggal masuk"><input className="input" type="date" name="received_at" defaultValue={ymdWIB()} /></Field>
            <Field label="Pemasok / sumber barang"><input className="input" name="supplier" maxLength={120} /></Field>
            <Field label="Nomor referensi"><input className="input" name="ref" maxLength={80} placeholder="No. nota / surat jalan" /></Field>
            <Field label="Harga modal (Rp)"><input className="input" type="number" min={0} name="cost" /></Field>
            <Field label="Keterangan"><input className="input" name="notes" /></Field>
            <div className="sm:col-span-2"><SubmitButton>Simpan barang masuk</SubmitButton></div>
          </ActionForm>
        </Card>
        <Card title="Input massal nomor seri (satu per baris)">
          <ActionForm action={receiveBulkAction} resetOnSuccess className="space-y-3">
            <Field label="Produk"><select className="input" name="product_id" required defaultValue=""><option value="" disabled>Pilih produk…</option>{ser.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></Field>
            <div className="grid gap-3 sm:grid-cols-2"><Branch /><Cond /></div>
            <Field label="Daftar nomor seri" hint="Duplikat di input atau di database akan menolak seluruh input."><textarea className="input font-mono" name="serials" rows={6} required /></Field>
            <SubmitButton>Simpan semua</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Terima aksesori (kuantitas)" className="lg:col-span-2">
          <ActionForm action={receiveGoodsQtyAction} resetOnSuccess className="grid gap-3 sm:grid-cols-4">
            <Field label="Produk" className="sm:col-span-2"><select className="input" name="product_id" required defaultValue=""><option value="" disabled>Pilih aksesori…</option>{qty.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></Field>
            <Branch />
            <Field label="Jumlah"><input className="input" type="number" min={1} name="qty" required /></Field>
            <Field label="Tanggal masuk"><input className="input" type="date" name="received_at" defaultValue={ymdWIB()} /></Field>
            <Field label="Pemasok"><input className="input" name="supplier" maxLength={120} /></Field>
            <Field label="Nomor referensi"><input className="input" name="ref" maxLength={80} /></Field>
            <Field label="Keterangan"><input className="input" name="reason" /></Field>
            <div className="sm:self-end"><SubmitButton>Tambah stok</SubmitButton></div>
          </ActionForm>
        </Card>
      </div>
      <h2 className="mb-2 mt-6 font-semibold">Riwayat barang masuk</h2>
      {recent.length === 0 ? <Empty title="Belum ada barang masuk" /> : (
        <TableWrap><table className="tbl"><thead><tr><th>Tanggal</th><th>Produk</th><th className="text-right">Jml</th><th>Pemasok</th><th>Referensi</th><th>Petugas</th></tr></thead><tbody>
          {recent.map((m) => (<tr key={m.id}><td className="whitespace-nowrap">{fdatetime(m.created_at)}</td><td>{m.products?.name}{m.inventory_units && <div><Chip>{m.inventory_units.internal_asset_code}</Chip></div>}</td><td className="text-right text-ok">+{nf(m.qty)}</td><td>{m.supplier ?? '-'}</td><td className="text-xs">{m.ref_no && <Chip>{m.ref_no}</Chip>} {m.note ?? m.reason}</td><td>{m.profiles?.full_name ?? '-'}</td></tr>))}
        </tbody></table></TableWrap>)}
    </>
  );
}

async function IssueTab({ ctx }: { ctx: Ctx }) {
  const branch = ctx.branch;
  const [units, bal, recent] = await Promise.all([
    branch ? run<U[]>('unit', () => ctx.sb.from('inventory_units').select('id,product_id,internal_asset_code,serial_number,products(name)').eq('branch_id', branch.id).eq('status', 'available').eq('archived', false).order('internal_asset_code').limit(500)) : [],
    branch ? run<B[]>('saldo', () => ctx.sb.from('inventory_balances').select('product_id,qty,products(name,sku)').eq('branch_id', branch.id).gt('qty', 0).limit(500)) : [],
    run<MOut[]>('riwayat keluar', () => ctx.sb.from('stock_movements').select('id,created_at,qty,reason,ref_no,note,products(name),branches(name),profiles:actor_id(full_name)').eq('type', 'issue').in('branch_id', ctx.branchIds).order('created_at', { ascending: false }).limit(20)),
  ]);
  const Common = () => (<>
    <Field label="Alasan"><select className="input" name="reason" required defaultValue="rusak">{Object.entries(ISSUE_REASONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
    <Field label="Tanggal keluar"><input className="input" type="date" name="date" defaultValue={ymdWIB()} /></Field>
    <Field label="Keterangan" className="sm:col-span-2" hint="Wajib diisi bila alasan “Pengeluaran lainnya”."><input className="input" name="note" maxLength={300} /></Field>
  </>);
  return (
    <>
      <p className="mb-4 text-sm text-ink-500">Barang keluar mengurangi stok untuk pengeluaran di luar penjualan (rusak, internal, hilang, dll.). Stok berkurang otomatis setelah dikonfirmasi; penjualan tetap dicatat lewat POS.</p>
      {branch && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={`Unit berseri di ${branch.name} (${units.length})`}>
            {units.length === 0 ? <Empty title="Tidak ada unit tersedia" /> : (
              <ActionForm action={issueStockAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="branch_id" value={branch.id} />
                <Field label="Unit" className="sm:col-span-2"><select className="input" name="item" required defaultValue=""><option value="" disabled>Pilih unit…</option>{units.map((u) => <option key={u.id} value={`${u.product_id}:${u.id}`}>{u.internal_asset_code} · {u.products?.name}{u.serial_number ? ` · SN ${u.serial_number}` : ''}</option>)}</select></Field>
                <Common />
                <div className="sm:col-span-2"><SubmitButton confirm="Keluarkan unit ini dari stok? Tindakan tercatat di riwayat.">Catat barang keluar</SubmitButton></div>
              </ActionForm>)}
          </Card>
          <Card title={`Aksesori di ${branch.name} (${bal.length})`}>
            {bal.length === 0 ? <Empty title="Tidak ada aksesori bersaldo" /> : (
              <ActionForm action={issueStockAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="branch_id" value={branch.id} />
                <Field label="Produk"><select className="input" name="item" required defaultValue=""><option value="" disabled>Pilih aksesori…</option>{bal.map((b) => <option key={b.product_id} value={b.product_id}>{b.products?.sku} · {b.products?.name} (stok {nf(b.qty)})</option>)}</select></Field>
                <Field label="Jumlah"><input className="input" type="number" name="qty" min={1} required /></Field>
                <Common />
                <div className="sm:col-span-2"><SubmitButton confirm="Keluarkan barang ini dari stok?">Catat barang keluar</SubmitButton></div>
              </ActionForm>)}
          </Card>
        </div>)}
      <h2 className="mb-2 mt-6 font-semibold">Riwayat barang keluar</h2>
      {recent.length === 0 ? <Empty title="Belum ada barang keluar" /> : (
        <TableWrap><table className="tbl"><thead><tr><th>Tanggal</th><th>No.</th><th>Produk</th><th className="text-right">Jml</th><th>Alasan</th><th>Petugas</th></tr></thead><tbody>
          {recent.map((m) => (<tr key={m.id}><td className="whitespace-nowrap">{fdatetime(m.created_at)}</td><td>{m.ref_no && <Chip>{m.ref_no}</Chip>}</td><td>{m.products?.name}</td><td className="text-right text-bad">{m.qty}</td><td>{m.reason}{m.note && <div className="text-xs text-ink-500">{m.note}</div>}</td><td>{m.profiles?.full_name ?? '-'}</td></tr>))}
        </tbody></table></TableWrap>)}
    </>
  );
}
