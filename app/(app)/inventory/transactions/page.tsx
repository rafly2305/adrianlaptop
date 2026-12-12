import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { CONDITION, STOCKOUT_REASONS, STOCKOUT_STATUS } from '@/lib/labels';
import { can } from '@/lib/permissions';
import { fdatetime, nf, ymdWIB } from '@/lib/format';
import { Card, Chip, Empty, Field, PageHeader, StatusBadge, TableWrap, one } from '@/components/ui';
import { Tabs } from '@/components/Tabs';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { receiveBulkAction } from '../actions';
import { cancelStockOutAction, receiveGoodsQtyAction, receiveGoodsUnitAction, requestStockOutAction } from '../stock-actions';

/**
 * Transaksi Stok — Barang Masuk dan Barang Keluar.
 * Barang masuk dari supplier HARUS lewat Pengadaan (penerimaan Sales + verifikasi PIC). Penerimaan langsung di tab ini
 * hanya untuk Admin/PIC dan Super Admin. Barang keluar (rusak/hilang/internal) = pengajuan Sales + persetujuan PIC;
 * stok berkurang satu kali saat disetujui. Penjualan = POS, servis = konfirmasi spare part, transfer = menu transfer.
 */
const TABS = [['masuk', 'Barang Masuk'], ['keluar', 'Barang Keluar']] as const;

type MIn = { id: string; created_at: string; qty: number; reason: string | null; ref_no: string | null; supplier: string | null; note: string | null; products: { name: string } | null; branches: { name: string } | null; profiles: { full_name: string } | null; inventory_units: { internal_asset_code: string } | null };
type U = { id: string; product_id: string; internal_asset_code: string; serial_number: string | null; products: { name: string } | null };
type B = { product_id: string; qty: number; products: { name: string; sku: string } | null };
type Req = { id: string; number: string; reason_type: string; qty: number; status: string; note: string; decision_note: string | null; requested_at: string; requested_by: string; products: { name: string } | null; inventory_units: { internal_asset_code: string } | null; profiles: { full_name: string } | null };
type MOut = { id: string; created_at: string; qty: number; reason: string | null; ref_no: string | null; note: string | null; products: { name: string } | null; branches: { name: string } | null; profiles: { full_name: string } | null };

export default async function Transactions({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePage('stock.request');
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
  const direct = can(ctx.role, 'inventory.manage');
  return (
    <>
      <div className="mb-4 rounded border border-info/30 bg-info-soft p-3 text-sm">Barang dari supplier dicatat lewat <Link className="underline" href="/inventory/procurement">Pengadaan Barang</Link>: Sales menerima &amp; memeriksa, PIC memverifikasi, baru masuk stok.{!direct && ' Penerimaan langsung hanya dapat dilakukan Admin/PIC.'}</div>
      {direct && <p className="mb-4 text-sm text-ink-500">Penerimaan langsung (di luar pengadaan, mis. saldo awal) hanya untuk Admin/PIC dan tercatat di audit log. Setiap unit berseri mendapat kode internal otomatis. Kosongkan nomor seri bila belum diketahui — jangan diisi dengan nomor karangan.</p>}
      {direct && <div className="grid gap-4 lg:grid-cols-2">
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
      </div>}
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
  const [units, bal, reqs, recent] = await Promise.all([
    branch ? run<U[]>('unit', () => ctx.sb.from('inventory_units').select('id,product_id,internal_asset_code,serial_number,products(name)').eq('branch_id', branch.id).eq('status', 'available').eq('archived', false).order('internal_asset_code').limit(500)) : [],
    branch ? run<B[]>('saldo', () => ctx.sb.from('inventory_balances').select('product_id,qty,products(name,sku)').eq('branch_id', branch.id).gt('qty', 0).limit(500)) : [],
    run<Req[]>('pengajuan keluar', () => ctx.sb.from('stock_out_requests').select('id,number,reason_type,qty,status,note,decision_note,requested_at,requested_by,products(name),inventory_units(internal_asset_code),profiles:requested_by(full_name)').in('branch_id', ctx.branchIds).order('requested_at', { ascending: false }).limit(30)),
    run<MOut[]>('riwayat keluar', () => ctx.sb.from('stock_movements').select('id,created_at,qty,reason,ref_no,note,products(name),branches(name),profiles:actor_id(full_name)').eq('type', 'issue').in('branch_id', ctx.branchIds).order('created_at', { ascending: false }).limit(20)),
  ]);
  const Common = () => (<>
    <Field label="Penyebab"><select className="input" name="reason" required defaultValue="rusak">{Object.entries(STOCKOUT_REASONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
    <Field label="Keterangan / alasan" hint="Wajib."><input className="input" name="note" maxLength={300} required minLength={3} /></Field>
    <Field label="Hasil pemeriksaan (wajib untuk kehilangan)" className="sm:col-span-2" hint="Mis. sudah dicek rak, gudang, CCTV, dan transaksi terakhir."><input className="input" name="investigation" maxLength={500} /></Field>
  </>);
  return (
    <>
      <p className="mb-4 text-sm text-ink-500">Pengajuan barang rusak, hilang, atau kebutuhan internal. Sales mengajukan, Admin/PIC memverifikasi; stok berkurang satu kali saat disetujui. Penjualan tetap lewat POS, pemakaian spare part servis lewat konfirmasi PIC, dan perpindahan cabang lewat Transfer.</p>
      {branch && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={`Unit berseri di ${branch.name} (${units.length})`}>
            {units.length === 0 ? <Empty title="Tidak ada unit tersedia" /> : (
              <ActionForm action={requestStockOutAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="branch_id" value={branch.id} />
                <Field label="Unit" className="sm:col-span-2"><select className="input" name="item" required defaultValue=""><option value="" disabled>Pilih unit…</option>{units.map((u) => <option key={u.id} value={`${u.product_id}:${u.id}`}>{u.internal_asset_code} · {u.products?.name}{u.serial_number ? ` · SN ${u.serial_number}` : ''}</option>)}</select></Field>
                <Common />
                <div className="sm:col-span-2"><SubmitButton confirm="Ajukan barang keluar ke Admin/PIC? Stok berkurang setelah disetujui.">Ajukan barang keluar</SubmitButton></div>
              </ActionForm>)}
          </Card>
          <Card title={`Aksesori di ${branch.name} (${bal.length})`}>
            {bal.length === 0 ? <Empty title="Tidak ada aksesori bersaldo" /> : (
              <ActionForm action={requestStockOutAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="branch_id" value={branch.id} />
                <Field label="Produk"><select className="input" name="item" required defaultValue=""><option value="" disabled>Pilih aksesori…</option>{bal.map((b) => <option key={b.product_id} value={b.product_id}>{b.products?.sku} · {b.products?.name} (stok {nf(b.qty)})</option>)}</select></Field>
                <Field label="Jumlah"><input className="input" type="number" name="qty" min={1} required /></Field>
                <Common />
                <div className="sm:col-span-2"><SubmitButton confirm="Ajukan barang keluar ke Admin/PIC? Stok berkurang setelah disetujui.">Ajukan barang keluar</SubmitButton></div>
              </ActionForm>)}
          </Card>
        </div>)}
      <h2 className="mb-2 mt-6 font-semibold">Pengajuan barang keluar</h2>
      {reqs.length === 0 ? <Empty title="Belum ada pengajuan" /> : (
        <TableWrap><table className="tbl"><thead><tr><th>Tanggal</th><th>No.</th><th>Barang</th><th className="text-right">Jml</th><th>Penyebab</th><th>Status</th><th>Pengaju</th><th /></tr></thead><tbody>
          {reqs.map((r) => (<tr key={r.id}><td className="whitespace-nowrap">{fdatetime(r.requested_at)}</td><td><Chip>{r.number}</Chip></td><td>{r.products?.name}{r.inventory_units && <div><Chip>{r.inventory_units.internal_asset_code}</Chip></div>}</td><td className="text-right">{r.qty}</td>
            <td>{STOCKOUT_REASONS[r.reason_type]}<div className="text-xs text-ink-500">{r.note}</div></td><td><StatusBadge map={STOCKOUT_STATUS} value={r.status} />{r.decision_note && <div className="text-xs text-ink-500">{r.decision_note}</div>}</td><td>{r.profiles?.full_name ?? '-'}</td>
            <td>{r.status === 'submitted' && <ActionForm action={cancelStockOutAction}><input type="hidden" name="id" value={r.id} /><SubmitButton className="btn-ghost" confirm="Batalkan pengajuan ini?">Batalkan</SubmitButton></ActionForm>}</td></tr>))}
        </tbody></table></TableWrap>)}
      <h2 className="mb-2 mt-6 font-semibold">Riwayat barang keluar (stok sudah berkurang)</h2>
      {recent.length === 0 ? <Empty title="Belum ada barang keluar" /> : (
        <TableWrap><table className="tbl"><thead><tr><th>Tanggal</th><th>No.</th><th>Produk</th><th className="text-right">Jml</th><th>Alasan</th><th>Petugas</th></tr></thead><tbody>
          {recent.map((m) => (<tr key={m.id}><td className="whitespace-nowrap">{fdatetime(m.created_at)}</td><td>{m.ref_no && <Chip>{m.ref_no}</Chip>}</td><td>{m.products?.name}</td><td className="text-right text-bad">{m.qty}</td><td>{m.reason}{m.note && <div className="text-xs text-ink-500">{m.note}</div>}</td><td>{m.profiles?.full_name ?? '-'}</td></tr>))}
        </tbody></table></TableWrap>)}
    </>
  );
}
