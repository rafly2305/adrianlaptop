import 'server-only';
import { headers } from 'next/headers';
import { AppError } from './errors';

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;

/** Normalisasi ke origin (tanpa path / slash akhir). Mengembalikan null bila tidak valid. */
function toOrigin(value: string | null | undefined): string | null {
  const v = value?.trim();
  if (!v) return null;
  try { return new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`).origin; } catch { return null; }
}

function isLocalOrigin(origin: string): boolean {
  try { return LOCAL_HOST.test(new URL(origin).hostname); } catch { return false; }
}

/** Origin permintaan saat ini (memperhitungkan proxy Vercel). */
export async function getRequestOrigin(): Promise<string | null> {
  const h = await headers();
  const host = (h.get('x-forwarded-host') ?? h.get('host'))?.split(',')[0]?.trim();
  if (!host) return null;
  const hostname = host.replace(/:\d+$/, '');
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim() || (LOCAL_HOST.test(hostname) ? 'http' : 'https');
  return toOrigin(`${proto}://${host}`);
}

/**
 * URL publik aplikasi, dipakai untuk tautan di email Supabase (emailRedirectTo).
 * Urutan:
 *  1. NEXT_PUBLIC_SITE_URL  (di production, nilai localhost diabaikan agar tidak pernah bocor ke email)
 *  2. VERCEL_PROJECT_PRODUCTION_URL (otomatis dari Vercel, hanya production)
 *  3. origin permintaan saat ini (development lokal => http://localhost:3000)
 */
export async function getSiteUrl(): Promise<string> {
  const isProd = process.env.NODE_ENV === 'production';
  const fromEnv = toOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (fromEnv && !(isProd && isLocalOrigin(fromEnv))) return fromEnv;

  if (isProd) {
    const vercel = toOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
    if (vercel) return vercel;
  }

  const requestOrigin = await getRequestOrigin();
  if (requestOrigin) return requestOrigin;

  if (!isProd) return fromEnv ?? 'http://localhost:3000';
  throw new AppError('config', 'NEXT_PUBLIC_SITE_URL belum diatur di server. Hubungi admin.');
}

/** Tujuan setelah login/verifikasi: hanya path relatif internal (mencegah open redirect). */
export function safeNextPath(next: string | null | undefined, fallback = '/customer'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return fallback;
  return next;
}
