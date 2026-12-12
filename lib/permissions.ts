/** Enam peran resmi. Nilai lama 'inventory_staff' dan 'hr' sudah dihapus dari aplikasi (lihat database/inventori/INV-1). */
export type Role = 'super_admin' | 'branch_admin' | 'sales' | 'service_staff' | 'technician' | 'finance';

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: 'Super Admin', branch_admin: 'Admin / PIC Cabang', sales: 'Sales Toko',
  service_staff: 'Customer Service & Garansi', technician: 'Teknisi', finance: 'Finance & Accounting',
};

export const ROLES = Object.keys(ROLE_LABEL) as Role[];
const ALL: Role[] = ROLES;
const OPS: Role[] = ROLES;

/** Nilai peran dari database yang dikenali aplikasi; selain itu (mis. akun lama 'hr') dianggap TIDAK punya akses. */
export function asRole(v: unknown): Role | null {
  return typeof v === 'string' && (ROLES as string[]).includes(v) ? (v as Role) : null;
}

export const PERMS = {
  'dashboard.view': ALL,
  'inventory.view': OPS,
  // Kelola inventaris: master produk, koreksi unit, penerimaan langsung, transfer, impor (PIC & Super Admin saja).
  'inventory.manage': ['super_admin', 'branch_admin'],
  // Stok opname: Sales menghitung, PIC memverifikasi (persetujuan di fungsi database).
  'inventory.count': ['super_admin', 'branch_admin', 'sales'],
  // Pengajuan barang keluar (rusak/hilang/internal) dan laporan kebutuhan barang.
  'stock.request': ['super_admin', 'branch_admin', 'sales'],
  'procurement.view': ['super_admin', 'branch_admin', 'sales', 'finance'],
  'procurement.manage': ['super_admin', 'branch_admin'],
  'procurement.approve': ['super_admin'],
  'receipt.input': ['super_admin', 'branch_admin', 'sales'],
  'receipt.verify': ['super_admin', 'branch_admin'],
  'approvals.view': ['super_admin', 'branch_admin'],
  'pos.sell': ['super_admin', 'branch_admin', 'sales'],
  'sales.view': ['super_admin', 'branch_admin', 'sales', 'finance', 'service_staff'],
  'sales.void': ['super_admin', 'branch_admin'],
  'sales.return': ['super_admin', 'branch_admin', 'sales'],
  'service.view': ['super_admin', 'branch_admin', 'service_staff', 'technician', 'sales'],
  'service.write': ['super_admin', 'branch_admin', 'service_staff'],
  'service.verify': ['super_admin', 'branch_admin', 'service_staff'],
  'service.diagnose': ['super_admin', 'branch_admin', 'technician'],
  'service.create': ['super_admin', 'branch_admin', 'service_staff', 'sales'],
  'service.handover': ['super_admin', 'branch_admin', 'service_staff', 'sales'],
  'technician.view': ['super_admin', 'branch_admin', 'technician'],
  'cashier.view': ['super_admin', 'branch_admin', 'sales', 'finance', 'service_staff'],
  'cashier.manage': ['super_admin', 'branch_admin', 'service_staff', 'sales'],
  'cashier.reverse': ['super_admin', 'branch_admin'],
  'reports.view': ['super_admin', 'branch_admin', 'finance'],
  'audit.view': ['super_admin', 'branch_admin'],
  'settings.manage': ['super_admin'],
  'users.manage': ['super_admin'],
} as const satisfies Record<string, readonly Role[]>;

export type Perm = keyof typeof PERMS;

export function can(role: Role | null | undefined, perm: Perm): boolean {
  return !!role && (PERMS[perm] as readonly Role[]).includes(role);
}
