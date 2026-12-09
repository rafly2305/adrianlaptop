'use client';
import { useEffect, useState } from 'react';

const MESSAGES: Record<string, { title: string; body: string }> = {
  expired: {
    title: 'Tautan verifikasi kedaluwarsa',
    body: 'Tautan verifikasi email sudah kedaluwarsa atau sudah pernah dipakai (sebagian aplikasi email membukanya otomatis). Coba masuk dengan email dan password Anda; jika belum bisa, hubungi admin toko untuk mengirim ulang verifikasi.',
  },
  pkce: {
    title: 'Tautan dibuka di browser berbeda',
    body: 'Verifikasi harus dibuka di browser dan perangkat yang sama dengan saat Anda mendaftar. Buka ulang tautan dari email di browser tersebut, atau coba masuk langsung jika akun sudah aktif.',
  },
  invalid: {
    title: 'Tautan verifikasi tidak valid',
    body: 'Tautan tidak dapat diproses. Coba masuk dengan email dan password Anda. Jika masih gagal, hubungi admin toko.',
  },
  session: {
    title: 'Sesi belum berhasil dibuat',
    body: 'Verifikasi diterima tetapi sesi login belum terbentuk. Silakan masuk secara manual melalui halaman login customer.',
  },
  noaccount: {
    title: 'Akun customer tidak ditemukan',
    body: 'Email ini terverifikasi, tetapi belum terhubung ke akun customer. Hubungi admin toko.',
  },
  missing: {
    title: 'Tautan verifikasi tidak lengkap',
    body: 'Tautan tidak berisi data verifikasi. Gunakan tautan terbaru dari email, atau masuk langsung jika akun sudah aktif.',
  },
};

function resolveReason(): string {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const raw = hash.get('error_code') ?? hash.get('error') ?? query.get('reason') ?? 'missing';
  if (raw === 'otp_expired') return 'expired';
  if (raw === 'access_denied') return 'invalid';
  return raw in MESSAGES ? raw : 'invalid';
}

export default function AuthErrorMessage() {
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => { setReason(resolveReason()); }, []);
  const m = MESSAGES[reason ?? 'missing'];
  return (
    <div role="alert">
      <h1 className="text-2xl font-semibold">{reason ? m.title : 'Memeriksa tautan…'}</h1>
      {reason && <p className="mb-6 mt-2 text-sm text-ink-500">{m.body}</p>}
    </div>
  );
}
