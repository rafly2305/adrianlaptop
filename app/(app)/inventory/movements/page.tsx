import { legacyRedirect } from '@/lib/legacy-redirect';

/** Halaman lama digabung ke /inventory/monitoring (tab "riwayat"). Pengalihan ini menjaga tautan & bookmark lama. */
export default async function Legacy({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await legacyRedirect('/inventory/monitoring', searchParams, { tab: 'riwayat' });
}
