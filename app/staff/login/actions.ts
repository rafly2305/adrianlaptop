'use server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { parse, safe, type ActionState } from '@/lib/action';
import { AppError } from '@/lib/errors';
import { logActivity } from '@/lib/activity';

export async function loginAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({ email: z.string().email('Email tidak valid'), password: z.string().min(1, 'Password wajib diisi') }), fd);
    const sb = await createClient();
    const { data, error } = await sb.auth.signInWithPassword({ email: v.email, password: v.password });
    if (error) {
      // Pesan sama untuk semua kegagalan kredensial (tidak membocorkan apakah email terdaftar)
      if (/fetch|network|timeout|abort/i.test(error.message)) throw new AppError('db', 'Tidak dapat terhubung ke layanan login. Coba lagi sebentar.');
      throw new AppError('auth', 'Email atau password salah.');
    }
    // Halaman ini khusus karyawan: akun tanpa profil aktif (mis. akun customer) tidak boleh mempertahankan sesi di sini.
    const { data: profile, error: profileError } = await sb.from('profiles').select('id,active').eq('id', data.user.id).maybeSingle();
    if (profileError) { await sb.auth.signOut(); throw new AppError('db', 'Tidak dapat memverifikasi akun. Coba lagi sebentar.'); }
    if (!profile || !profile.active) {
      await sb.auth.signOut();
      throw new AppError('forbidden', 'Akun ini tidak memiliki akses karyawan atau belum diaktifkan admin. Customer silakan gunakan Login Customer.');
    }
    await logActivity({ actorId: data.user.id, action: 'auth.login', entity: 'auth', detail: { email: v.email } });
    redirect('/dashboard');
  });
}

export async function logoutAction() {
  const sb = await createClient();
  const { data } = await sb.auth.getUser();
  if (data.user) await logActivity({ actorId: data.user.id, action: 'auth.logout', entity: 'auth' });
  await sb.auth.signOut();
  redirect('/staff/login');
}
