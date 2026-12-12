import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { can } from '@/lib/permissions';
import { MOVEMENT } from '@/lib/labels';
import { addDays, endOfDay, fdatetime, isYmd, nf, rupiah, safeLike, startOfDay, ymdWIB } from '@/lib/format';
import { Badge, Card, Chip, Empty, PageHeader, Pagination, Stat, TableWrap, one, pageNum } from '@/components/ui';
import { Tabs } from '@/components/Tabs';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { setMinStockAction } from '../stock-actions';

/**
 * Monitoring Inventaris — gabungan tiga halaman lama:
 *   Ringkasan Inventaris (/inventory/summary), Stok Menipis (/inventory/low), Riwayat Pergerakan Stok (/inventory/movements).
 * Hanya MEMBACA data (stok & pergerakan); satu-satunya penulisan adalah batas minimal stok (setMinStockAction, tidak berubah).
 */
const PS = 30;
const TABS = [['ringkasan', 'Ringkasan'], ['menipis', 'Stok Menipis'], ['riwayat', 'Riwayat Pergerakan']] as const;
type TabKey = (typeof TABS)[number][0];

type P = { id: string; sku: string; name: string; default_price: number | null; min_stock: number | null; category_id: string | null };
type S = { product_id: string; branch_id: string; available: number; total: number };
type Recent = { id: string; created_at: string; type: string; qty: number; products: { name: string } | null };
type M = { id: string; created_at: string; type: string; qty: number; stock_before: number | null; stock_after: number | null; reason: string | null; ref_no: string | null; note: string | null; supplier: string | null;
  products: { name: string; sku: string } | null; branches: { name: string } | null; profiles: { full_name: string } | null; inventory_units: { internal_asset_code: string } | null };

export default async function Monitoring({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePage('inventory.view');
  const sp = await searchParams;
  const tab: TabKey = (TABS.find(([k]) => k === one(sp.tab))?.[0]) ?? 'ringkasan';
  const q = safeLike(one(sp.q) ?? ''), cat = one(sp.cat) ?? '', statusF = one(sp.status) ?? '', type = one(sp.type) ?? '';
  const to = isYmd(sp.to) ? sp.to : ymdWIB();
  const from = isYmd(sp.from) ? sp.from : addDays(to, -29);
  const page = pageNum(sp.page);
  const write = can(ctx.role, 'inventory.manage');
  const filtered = !!q || !!cat;

  // ---- Data stok (dipakai kartu ringkasan di semua tab) ----
  const [cats, prods, stock] = await Promise.all([
    run<{ id: string; name: string }[]>('kategori', () => ctx.sb.from('categories').select('id,name').order('name')),
    run<P[]>('produk', () => ctx.sb.from('products').select('id,sku,name,default_price,min_stock,category_id').eq('archived', false).order('name').limit(2000)),
    run<S[]>('stok', () => ctx.sb.from('product_stock').select('product_id,branch_id,available,total').in('branch_id', ctx.branchIds).limit(20000)),
  ]);
  const ql = q.toLowerCase();
  const list = prods.filter((p) => (!cat || p.category_id === cat) && (!ql || p.name.toLowerCase().includes(ql) || p.sku.toLowerCase().includes(ql)));
  const pset = new Set(list.map((p) => p.id));
  const byProd = new Map<string, { avail: number; total: number }>();
  stock.filter((s) => pset.has(s.product_id)).forEach((s) => {
    const a = byProd.get(s.product_id) ?? { avail: 0, total: 0 }; a.avail += s.available; a.total += s.total; byProd.set(s.product_id, a);
  });
  let units = 0, low = 0, out = 0, value = 0, noPrice = 0, stocked = 0, withMin = 0, atMin = 0;
  list.forEach((p) => {
    const st = byProd.get(p.id) ?? { avail: 0, total: 0 };
    units += st.avail;
    if (st.avail > 0) { stocked += 1; if (p.default_price) value += st.avail * Number(p.default_price); else noPrice += 1; }
    if (st.avail === 0 && (st.total > 0 || p.min_stock != null)) out += 1;
    if (p.min_stock != null && st.avail > 0 && st.avail <= p.min_stock) low += 1;
    if (p.min_stock != null) { withMin += 1; if (st.avail <= p.min_stock) atMin += 1; }
  });

  // ---- Query pergerakan stok (dipakai tab Ringkasan & Riwayat); filter nama/SKU/kategori lewat join produk ----
  const mv = (cols: string, prodCols: string | null, count = false) => {
    const embed = prodCols ? `,products${filtered ? '!inner' : ''}(${prodCols})` : filtered ? ',products!inner(id)' : '';
    let qb = ctx.sb.from('stock_movements').select(`${cols}${embed}`, count ? { count: 'exact' as const } : undefined)
      .in('branch_id', ctx.branchIds).gte('created_at', startOfDay(from)).lte('created_at', endOfDay(to));
    if (cat) qb = qb.eq('products.category_id', cat);
    if (q) qb = qb.or(`name.ilike.%${q}%,sku.ilike.%${q}%`, { referencedTable: 'products' });
    return qb;
  };

  const filterParams = { q, cat, from: one(sp.from), to: one(sp.to) };
  const href = (t: TabKey, extra: Record<string, string> = {}) => `/inventory/monitoring?${new URLSearchParams({ tab: t, ...extra }).toString()}`;

  // ---- Data khusus tab ----
  let body: React.ReactNode = null;

  if (tab === 'ringkasan') {
    const [mvPeriod, recent] = await Promise.all([
      run<{ type: string; qty: number }[]>('gerak periode', () => mv('type,qty', null).limit(20000)),
      run<Recent[]>('gerak terbaru', () => mv('id,created_at,type,qty', 'name').order('created_at', { ascending: false }).limit(10)),
    ]);
    const sum = (types: string[]) => mvPeriod.filter((m) => types.includes(m.type)).reduce((a, m) => a + Math.abs(m.qty), 0);
    body = (
      <>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Barang masuk (periode)" value={nf(sum(['receive', 'transfer_in']))} hint={`${from} s/d ${to}`} />
          <Stat label="Barang keluar (periode)" value={nf(sum(['issue']))} hint="Di luar penjualan" />
          <Stat label="Terjual (periode)" value={nf(sum(['sale']))} />
          <Stat label="Estimasi nilai persediaan" value={rupiah(value)} hint={noPrice ? `${noPrice} produk belum berharga tidak dihitung` : 'Berdasarkan harga jual'} />
        </div>
        <Card title="Pergerakan stok terbaru" actions={<Link className="text-sm text-brand" href={href('riwayat', Object.fromEntries(Object.entries(filterParams).filter(([, v]) => v) as [string, string][]))}>Lihat semua</Link>}>
          {recent.length === 0 ? <Empty title="Belum ada pergerakan pada filter ini" /> : (
            <TableWrap><table className="tbl"><thead><tr><th>Waktu</th><th>Produk</th><th>Jenis</th><th className="text-right">Jml</th></tr></thead><tbody>
              {recent.map((m) => (<tr key={m.id}><td className="whitespace-nowrap">{fdatetime(m.created_at)}</td><td>{m.products?.name}</td><td><Badge tone="info">{MOVEMENT[m.type] ?? m.type}</Badge></td><td className={`text-right font-medium ${m.qty < 0 ? 'text-bad' : 'text-ok'}`}>{m.qty > 0 ? '+' : ''}{m.qty}</td></tr>))}
            </tbody></table></TableWrap>)}
        </Card>
      </>
    );
  }

  if (tab === 'menipis') {
    const pmap = new Map(list.map((p) => [p.id, p]));
    const bname = new Map(ctx.scopeBranches.map((b) => [b.id, b.name]));
    const rows = stock.map((s) => ({ s, p: pmap.get(s.product_id) })).filter((x) => x.p && x.p.min_stock != null && x.s.available <= (x.p.min_stock as number))
      .map((x) => ({ p: x.p as P, branch: bname.get(x.s.branch_id) ?? '-', cur: x.s.available, min: (x.p as P).min_stock as number }))
      .filter((r) => (statusF === 'habis' ? r.cur === 0 : statusF === 'menipis' ? r.cur > 0 : true))
      .sort((a, b) => a.cur - b.cur || a.p.name.localeCompare(b.p.name));
    const total = new Map<string, number>();
    stock.forEach((s) => total.set(s.product_id, (total.get(s.product_id) ?? 0) + s.available));
    body = (
      <>
        {rows.length === 0 ? <Empty title="Tidak ada produk yang stoknya menipis" hint="Atur batas minimal stok di bagian bawah halaman ini agar peringatan muncul." /> : (
          <TableWrap><table className="tbl"><thead><tr><th>Produk</th><th>SKU</th><th className="text-right">Stok</th><th className="text-right">Minimum</th><th>Status</th><th className="w-40">Indikator</th></tr></thead><tbody>
            {rows.map((r, i) => (<tr key={i}>
              <td>{r.p.name}</td><td><span className="chip">{r.p.sku}</span></td>
              <td className="text-right font-medium">{nf(r.cur)}</td><td className="text-right">{nf(r.min)}</td>
              <td>{r.cur === 0 ? <Badge tone="bad">Habis</Badge> : <Badge tone="warn">Menipis</Badge>}</td>
              <td><div className="h-2 w-full rounded bg-canvas"><div className={`h-2 rounded ${r.cur === 0 ? 'bg-bad' : 'bg-warn'}`} style={{ width: `${Math.min(100, r.min > 0 ? Math.round((r.cur / r.min) * 100) : 0)}%` }} /></div></td>
            </tr>))}
          </tbody></table></TableWrap>)}
        {write && (
          <details className="card mt-6">
            <summary className="cursor-pointer px-4 py-3 font-semibold">Atur batas minimal stok per produk</summary>
            <div className="space-y-1 border-t border-ink-300/40 p-4">
              {list.length === 0 && <p className="text-sm text-ink-500">Tidak ada produk pada filter ini.</p>}
              {list.map((p) => (
                <ActionForm key={p.id} action={setMinStockAction} className="flex flex-wrap items-center gap-2 text-sm">
                  <input type="hidden" name="product_id" value={p.id} />
                  <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-ink-500">· stok {nf(total.get(p.id) ?? 0)}</span></span>
                  <input className="input w-24 py-1" type="number" min={0} name="min_stock" defaultValue={p.min_stock ?? ''} placeholder="min." aria-label={`Minimum ${p.name}`} />
                  <SubmitButton className="btn-ghost py-1">Simpan</SubmitButton>
                </ActionForm>
              ))}
            </div>
          </details>)}
      </>
    );
  }

  if (tab === 'riwayat') {
    let query = mv('id,created_at,type,qty,stock_before,stock_after,reason,ref_no,note,supplier,branches(name),profiles:actor_id(full_name),inventory_units(internal_asset_code)', 'name,sku', true)
      .order('created_at', { ascending: false }).range((page - 1) * PS, page * PS - 1);
    if (type && MOVEMENT[type]) query = query.eq('type', type);
    const { data, count, error } = await query;
    if (error) throw Object.assign(new Error('Gagal memuat riwayat stok'), { cause: error });
    const rows = (data ?? []) as unknown as M[];
    body = (
      <>
        {rows.length === 0 ? <Empty title="Tidak ada pergerakan pada filter ini" /> : (
          <TableWrap><table className="tbl"><thead><tr><th>Tanggal</th><th>Produk</th><th>Jenis</th><th className="text-right">Perubahan</th><th className="text-right">Sebelum</th><th className="text-right">Sesudah</th><th>Referensi</th><th>Oleh</th></tr></thead><tbody>
            {rows.map((m) => (<tr key={m.id}>
              <td className="whitespace-nowrap">{fdatetime(m.created_at)}</td>
              <td>{m.products?.name}{m.inventory_units && <div><Chip>{m.inventory_units.internal_asset_code}</Chip></div>}</td>
              <td><Badge tone="info">{MOVEMENT[m.type] ?? m.type}</Badge></td>
              <td className={`text-right font-medium ${m.qty < 0 ? 'text-bad' : m.qty > 0 ? 'text-ok' : ''}`}>{m.qty > 0 ? '+' : ''}{nf(m.qty)}</td>
              <td className="text-right">{m.stock_before == null ? '-' : nf(m.stock_before)}</td><td className="text-right">{m.stock_after == null ? '-' : nf(m.stock_after)}</td>
              <td className="max-w-xs text-xs">{m.ref_no && <div><Chip>{m.ref_no}</Chip></div>}<div>{m.reason}</div>{m.supplier && <div className="text-ink-500">Pemasok: {m.supplier}</div>}{m.note && <div className="text-ink-500">{m.note}</div>}</td>
              <td>{m.profiles?.full_name ?? '-'}</td>
            </tr>))}
          </tbody></table></TableWrap>)}
        <Pagination page={page} pageSize={PS} total={count ?? 0} basePath="/inventory/monitoring" params={{ tab: 'riwayat', q, cat, type, from: one(sp.from), to: one(sp.to) }} />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Monitoring Inventaris" sub={`Ringkasan stok, produk yang menipis, dan riwayat pergerakan — toko ${ctx.branch?.name ?? 'Cidodol'}`} />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total produk" value={nf(list.length)} hint={`${nf(stocked)} produk berstok`} />
        <Stat label="Total stok tersedia" value={nf(units)} hint="Unit/pcs tersedia untuk dijual" />
        <Stat label="Stok menipis" value={nf(low)} tone={low ? 'warn' : undefined} hint={<Link className="text-brand" href={href('menipis', { status: 'menipis' })}>Lihat daftar</Link>} />
        <Stat label="Stok habis" value={nf(out)} tone={out ? 'bad' : undefined} hint={<Link className="text-brand" href={href('menipis', { status: 'habis' })}>Lihat daftar</Link>} />
      </div>
      {withMin === 0 ? (
        <p role="status" className="mb-4 rounded-lg border border-ink-300/60 bg-white px-4 py-3 text-sm text-ink-500">Batas minimal stok belum diatur untuk produk mana pun. Atur di tab <Link className="text-brand" href={href('menipis')}>Stok Menipis</Link> agar peringatan muncul.</p>
      ) : atMin > 0 ? (
        <p role="status" className="mb-4 rounded-lg border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn"><b>{nf(atMin)} produk</b> stoknya sudah mencapai batas minimum atau lebih rendah. <Link className="underline" href={href('menipis')}>Lihat tabelnya</Link>.</p>
      ) : (
        <p role="status" className="mb-4 rounded-lg border border-ok/30 bg-ok-soft px-4 py-3 text-sm text-ok">Semua produk yang punya batas minimal masih di atas batas tersebut.</p>
      )}

      <Tabs tabs={TABS} active={tab} basePath="/inventory/monitoring" params={filterParams} label="Bagian monitoring inventaris" />

      <form className="mb-4 flex flex-wrap items-end gap-2" method="get">
        <input type="hidden" name="tab" value={tab} />
        <input className="input w-full sm:w-56" name="q" defaultValue={q} placeholder="Nama / SKU barang" aria-label="Cari nama atau SKU barang" />
        <select name="cat" defaultValue={cat} className="input w-full sm:w-auto" aria-label="Kategori"><option value="">Semua kategori</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        {tab === 'menipis' && (
          <select name="status" defaultValue={statusF} className="input w-full sm:w-auto" aria-label="Status"><option value="">Menipis & habis</option><option value="menipis">Menipis</option><option value="habis">Habis</option></select>
        )}
        {tab === 'riwayat' && (
          <select className="input w-full sm:w-auto" name="type" defaultValue={type} aria-label="Jenis pergerakan"><option value="">Semua jenis</option>{Object.entries(MOVEMENT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        )}
        {tab !== 'menipis' && (
          <>
            <input className="input w-auto" type="date" name="from" defaultValue={from} aria-label="Dari tanggal" />
            <input className="input w-auto" type="date" name="to" defaultValue={to} aria-label="Sampai tanggal" />
          </>
        )}
        <button className="btn-primary">Terapkan</button>
      </form>

      {body}
    </>
  );
}
