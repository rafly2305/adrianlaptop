import { redirect } from 'next/navigation';

type SP = Record<string, string | string[] | undefined>;

/**
 * Rute inventaris lama (ringkasan, stok menipis, riwayat, barang masuk/keluar) digabung ke halaman baru.
 * Rute lama dipertahankan sebagai pengalihan permanen sisi server agar bookmark, tautan lama, dan riwayat
 * browser tidak menghasilkan 404. Parameter pencarian lama (kategori, tanggal, dst.) ikut dibawa.
 */
export async function legacyRedirect(to: string, searchParams: Promise<SP>, extra: Record<string, string>): Promise<never> {
  const sp = await searchParams;
  const q = new URLSearchParams();
  Object.entries(sp).forEach(([k, v]) => { const s = Array.isArray(v) ? v[0] : v; if (s) q.set(k, s); });
  Object.entries(extra).forEach(([k, v]) => q.set(k, v));
  redirect(`${to}?${q.toString()}`);
}
