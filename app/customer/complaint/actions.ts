'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { parse, safe, type ActionState } from '@/lib/action';
import { AppError } from '@/lib/errors';

export async function createCustomerComplaintAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({
      brand: z.string().trim().min(2, 'Merek laptop wajib diisi.').max(80),
      model: z.string().trim().min(2, 'Model laptop wajib diisi.').max(120),
      category: z.enum(['Kerusakan laptop', 'Kendala garansi', 'Kendala pelayanan', 'Konsultasi teknis', 'Lainnya']),
      description: z.string().trim().min(10, 'Jelaskan keluhan minimal 10 karakter.').max(2000),
    }), fd);
    const sb = await createClient();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new AppError('auth', 'Silakan login terlebih dahulu.');
    const { data: account } = await sb.from('customer_accounts').select('user_id').eq('user_id', auth.user.id).maybeSingle();
    if (!account) throw new AppError('forbidden', 'Akun ini tidak terdaftar sebagai akun customer.');
    const { data, error } = await sb.rpc('customer_create_complaint', {
      p_brand: v.brand, p_model: v.model, p_category: v.category, p_description: v.description,
    });
    if (error || !data) throw new AppError('db', 'Pengaduan belum dapat dikirim. Silakan coba kembali atau hubungi Customer Service.');
    revalidatePath('/customer');
    redirect(`/customer/tickets/${data}`);
  });
}
