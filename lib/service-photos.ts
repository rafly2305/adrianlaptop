import 'server-only';
import { randomUUID } from 'node:crypto';
import { createAdminClient } from './supabase/admin';
import { AppError } from './errors';

const BUCKET = 'service-photos';
const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const MAX_PHOTOS = 4;
export const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

/** Ambil file foto yang benar-benar diisi dari FormData. */
export function photoFiles(fd: FormData, field = 'photos'): File[] {
  return fd.getAll(field).filter((f): f is File => typeof f !== 'string' && f.size > 0);
}

/** Unggah foto ke bucket privat. Jalur: <tiket>/<uuid>.<ext>. Pemanggil wajib sudah memastikan pengguna boleh mengakses tiket. */
export async function uploadServicePhotos(ticketId: string, files: File[]): Promise<string[]> {
  if (!files.length) return [];
  if (files.length > MAX_PHOTOS) throw new AppError('validation', `Maksimal ${MAX_PHOTOS} foto per pengisian.`);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_TOTAL_BYTES) throw new AppError('validation', 'Total ukuran foto melebihi 4 MB. Kecilkan atau kurangi foto.');
  const admin = createAdminClient();
  const paths: string[] = [];
  for (const f of files) {
    const ext = TYPES[f.type];
    if (!ext) throw new AppError('validation', 'Foto harus berformat JPG, PNG, atau WEBP.');
    const path = `${ticketId}/${randomUUID()}.${ext}`;
    const { error } = await admin.storage.from(BUCKET).upload(path, Buffer.from(await f.arrayBuffer()), { contentType: f.type, upsert: false });
    if (error) throw new AppError('validation', 'Foto belum dapat diunggah. Pastikan bucket "service-photos" sudah dibuat (SERVIS-2).');
    paths.push(path);
  }
  return paths;
}

/** Tautan sementara (1 jam) untuk foto. Jalur harus berasal dari data yang sudah lolos RLS. */
export async function signPhotos(paths: unknown): Promise<{ path: string; url: string }[]> {
  const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string' && !p.includes('..')) : [];
  if (!list.length) return [];
  const admin = createAdminClient();
  const { data } = await admin.storage.from(BUCKET).createSignedUrls(list, 3600);
  return (data ?? []).flatMap((d) => (d.signedUrl && d.path ? [{ path: d.path, url: d.signedUrl }] : []));
}
