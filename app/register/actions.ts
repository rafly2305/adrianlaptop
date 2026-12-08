'use server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { parse, safe, type ActionState } from '@/lib/action';
import { AppError } from '@/lib/errors';

export async function registerCustomerAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({
      full_name: z.string().trim().min(3, 'Nama minimal 3 karakter.').max(120),
      phone: z.string().trim().min(8, 'Nomor telepon tidak valid.').max(30),
      email: z.string().trim().email('Email tidak valid.').max(254),
      password: z.string().min(8, 'Password minimal 8 karakter.').max(72),
      confirm_password: z.string().min(1, 'Konfirmasi password wajib diisi.'),
    }).refine((x) => x.password === x.confirm_password, { message: 'Konfirmasi password tidak sama.', path: ['confirm_password'] }), fd);

    const sb = await createClient();
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
    const { data, error } = await sb.auth.signUp({
      email: v.email,
      password: v.password,
      options: {
        emailRedirectTo: siteUrl ? `${siteUrl.replace(/\/$/, '')}/customer` : undefined,
        data: { account_type: 'customer', full_name: v.full_name, phone: v.phone },
      },
    });
    if (error) {
      if (/already registered|already exists/i.test(error.message)) throw new AppError('validation', 'Email sudah terdaftar. Silakan masuk.');
      if (/fetch|network|timeout|abort/i.test(error.message)) throw new AppError('db', 'Tidak dapat terhubung ke layanan pendaftaran. Coba lagi.');
      throw new AppError('validation', error.message);
    }
    if (data.session) redirect('/customer');
    return { ok: true, message: 'Pendaftaran berhasil. Periksa email untuk mengonfirmasi akun, lalu masuk melalui halaman login customer.' };
  });
}
