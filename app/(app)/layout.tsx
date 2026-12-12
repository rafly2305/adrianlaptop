import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Bell } from 'lucide-react';
import { Shell, type NavChild, type NavGroup, type NavItem } from '@/components/Shell';
import { getContext } from '@/lib/context';
import { can, ROLE_LABEL, type Perm } from '@/lib/permissions';
import { logoutAction } from '../staff/login/actions';
import { run } from '@/lib/db';
import { OPEN_TICKET_STATUSES } from '@/lib/labels';

type NavDef = { href: string; label: string; icon: NavItem['icon']; perm: Perm; match?: string[]; children?: (NavChild & { perm: Perm })[] };
const NAV: { title: string; items: NavDef[] }[] = [
  { title: 'Menu Utama', items: [
    { href: '/dashboard', label: 'Dashboard', icon: 'dashboard', perm: 'dashboard.view' },
    { href: '/inventory/monitoring', label: 'Inventaris', icon: 'inventory', perm: 'inventory.view', children: [
      { href: '/inventory/monitoring', label: 'Monitoring Inventaris', perm: 'inventory.view' },
      { href: '/inventory/procurement', label: 'Pengadaan Barang', perm: 'procurement.view', match: ['/inventory/procurement', '/inventory/receipts'] },
      { href: '/inventory/transactions', label: 'Transaksi Stok', perm: 'stock.request' },
      { href: '/inventory/opname', label: 'Stok Opname', perm: 'inventory.count', match: ['/inventory/opname'] },
      { href: '/inventory/approvals', label: 'Persetujuan Stok', perm: 'approvals.view' },
    ] },
    { href: '/inventory/products', label: 'Produk', icon: 'products', perm: 'inventory.view', match: ['=/inventory', '/inventory/units', '/inventory/import', '/inventory/products'] },
    { href: '/pos', label: 'Penjualan (POS)', icon: 'pos', perm: 'pos.sell' },
    { href: '/sales', label: 'Riwayat Transaksi', icon: 'sales', perm: 'sales.view' },
    { href: '/service', label: 'Customer Service', icon: 'service', perm: 'service.view', children: [
      { href: '/service', label: 'Daftar Tiket', perm: 'service.view' },
      { href: '/service/new', label: 'Penerimaan Langsung', perm: 'service.create' },
      { href: '/service/purchase-links', label: 'Verifikasi Pembelian Customer', perm: 'service.verify' },
    ] },
    { href: '/technician', label: 'Dashboard Teknisi', icon: 'technician', perm: 'technician.view' },
    { href: '/cashier', label: 'Tagihan & Pembayaran', icon: 'cashier', perm: 'cashier.view' },
    { href: '/warranty', label: 'Garansi', icon: 'warranty', perm: 'service.view' },
    { href: '/reports', label: 'Laporan', icon: 'reports', perm: 'reports.view' },
  ] },
  { title: 'Menu Manajemen', items: [
    { href: '/users', label: 'User Management', icon: 'users', perm: 'users.manage' },
    { href: '/activity', label: 'Activity Log', icon: 'activity', perm: 'audit.view' },
  ] },
  { title: 'Menu Sistem', items: [
    { href: '/settings', label: 'Pengaturan', icon: 'settings', perm: 'settings.manage' },
  ] },
];

async function Notifications({ ids, scope, role }: { ids: string[]; scope: 'real' | 'demo'; role: Parameters<typeof can>[0] }) {
  const ctx = (await getContext())!;
  const items: { href: string; text: string }[] = [];
  try {
  if (can(role, 'service.view')) {
    const rows = await run<{ id: string }[]>('notif tiket', () => ctx.sb.from('service_tickets').select('id').in('branch_id', ids).eq('data_origin', scope).in('status', OPEN_TICKET_STATUSES).limit(200));
    if (rows.length) items.push({ href: '/service?status=open', text: `${rows.length} tiket layanan masih terbuka` });
  }
  if (can(role, 'inventory.view')) {
    const prods = await run<{ id: string; name: string; min_stock: number }[]>('notif stok', () => ctx.sb.from('products').select('id,name,min_stock').eq('archived', false).not('min_stock', 'is', null));
    if (prods.length) {
      const st = await run<{ product_id: string; available: number }[]>('notif stok2', () => ctx.sb.from('product_stock').select('product_id,available').in('branch_id', ids).in('product_id', prods.map((p) => p.id)));
      const sum = new Map<string, number>();
      st.forEach((s) => sum.set(s.product_id, (sum.get(s.product_id) ?? 0) + s.available));
      const low = prods.filter((p) => (sum.get(p.id) ?? 0) <= p.min_stock);
      if (low.length) items.push({ href: '/inventory/monitoring?tab=menipis', text: `${low.length} produk stok menipis` });
    }
  }
  if (can(role, 'receipt.input')) {
    const rows = await run<{ id: string }[]>('notif tiba', () => ctx.sb.from('procurement_orders').select('id').in('branch_id', ids).eq('data_origin', scope).eq('status', 'arrived').limit(50));
    if (rows.length) items.push({ href: '/inventory/procurement?status=arrived', text: `${rows.length} pesanan tiba — periksa & input penerimaan` });
  }
  if (can(role, 'approvals.view')) {
    const [rc, so, op, pt] = await Promise.all([
      run<{ id: string }[]>('notif rc', () => ctx.sb.from('goods_receipts').select('id').in('branch_id', ids).eq('status', 'submitted').limit(50)),
      run<{ id: string }[]>('notif so', () => ctx.sb.from('stock_out_requests').select('id').in('branch_id', ids).eq('status', 'submitted').limit(50)),
      run<{ id: string }[]>('notif op', () => ctx.sb.from('stock_opnames').select('id').in('branch_id', ids).eq('status', 'submitted').limit(50)),
      run<{ id: string }[]>('notif pt', () => ctx.sb.from('service_repair_parts').select('id').eq('stock_status', 'pending').limit(50)),
    ]);
    const n = rc.length + so.length + op.length + pt.length;
    if (n) items.push({ href: '/inventory/approvals', text: `${n} item menunggu verifikasi/persetujuan stok` });
  }
  if (can(role, 'procurement.approve')) {
    const rows = await run<{ id: string }[]>('notif proc', () => ctx.sb.from('procurement_orders').select('id').in('branch_id', ids).eq('status', 'submitted').limit(50));
    if (rows.length) items.push({ href: '/inventory/procurement?status=submitted', text: `${rows.length} pengajuan pengadaan menunggu persetujuan` });
  }
  } catch {
    // Notifikasi tidak boleh menjatuhkan seluruh aplikasi; tampilkan status gagal (bukan 'kosong').
    items.push({ href: '/dashboard', text: 'Notifikasi gagal dimuat. Muat ulang halaman.' });
  }
  return (
    <details className="relative">
      <summary className="relative cursor-pointer list-none rounded p-2 text-ink-500 hover:bg-canvas" aria-label={`Notifikasi (${items.length})`}>
        <Bell size={18} />{items.length > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-bad" />}
      </summary>
      <div className="absolute right-0 z-40 mt-1 w-64 rounded-lg border border-ink-300/60 bg-white p-2 text-sm shadow-lg">
        {items.length === 0 ? <p className="px-2 py-3 text-ink-500">Tidak ada notifikasi.</p> : items.map((i) => <Link key={i.href} href={i.href} className="block rounded px-2 py-2 hover:bg-canvas">{i.text}</Link>)}
      </div>
    </details>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  if (!ctx) redirect('/staff/login');
  if (!ctx.profile || !ctx.profile.active) redirect('/staff/login?e=noprofile');
  if (!ctx.role) redirect('/staff/login?e=role');
  const nav: NavGroup[] = NAV.map((g) => ({
    title: g.title,
    items: g.items.filter((n) => can(ctx.role, n.perm)).map(({ perm: _p, children, ...n }) => ({
      ...n, children: children?.filter((c) => can(ctx.role, c.perm)).map(({ perm: _c, ...c }) => c),
    })),
  })).filter((g) => g.items.length > 0);
  return (
    <Shell nav={nav} user={ctx.profile.full_name} role={ROLE_LABEL[ctx.role]} location={ctx.branch?.name ?? 'Cidodol'} logout={logoutAction}
      notifications={<Notifications ids={ctx.branchIds} scope={ctx.scope} role={ctx.role} />}>
      {children}
    </Shell>
  );
}
