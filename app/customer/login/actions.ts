'use server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { parse, safe, type ActionState } from '@/lib/action';
import { AppError } from '@/lib/errors';

export async function customerLoginAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({ email: z.string().email('Email tidak valid.'), password: z.string().min(1, 'Password wajib diisi.') }), fd);
    const sb = await createClient();
    const { data, error } = await sb.auth.signInWithPassword({ email: v.email, password: v.password });
    if (error?.code === 'email_not_confirmed') throw new AppError('auth', 'Email Anda belum diverifikasi. Buka tautan verifikasi yang dikirim ke email Anda.');
    if (error && /fetch|network|timeout|abort/i.test(error.message)) throw new AppError('db', 'Tidak dapat terhubung ke layanan login. Coba lagi sebentar.');
    if (error || !data.user) throw new AppError('auth', 'Email atau password salah.');
    const { data: account, error: accountError } = await sb.from('customer_accounts').select('user_id').eq('user_id', data.user.id).maybeSingle();
    if (accountError || !account) {
      await sb.auth.signOut();
      throw new AppError('forbidden', 'Akun ini bukan akun customer. Gunakan halaman login karyawan jika Anda petugas toko.');
    }
    redirect('/customer');
  });
}
