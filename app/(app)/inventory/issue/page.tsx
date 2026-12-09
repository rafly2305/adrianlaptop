import { legacyRedirect } from '@/lib/legacy-redirect';

/** Halaman lama digabung ke /inventory/transactions (tab "keluar"). Pengalihan ini menjaga tautan & bookmark lama. */
export default async function Legacy({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await legacyRedirect('/inventory/transactions', searchParams, { tab: 'keluar' });
}
