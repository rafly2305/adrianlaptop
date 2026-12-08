'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { parse, safe, type ActionState } from '@/lib/action';
import { AppError } from '@/lib/errors';

export async function claimTicketAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({ ticket_no: z.string().trim().min(6, 'Nomor tiket wajib diisi.').max(60), phone: z.string().trim().min(8, 'Nomor telepon tidak valid.').max(30) }), fd);
    const sb = await createClient();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new AppError('auth', 'Silakan login kembali.');
    const { error } = await sb.rpc('claim_customer_ticket', { p_ticket_no: v.ticket_no, p_phone: v.phone });
    if (error) {
      const message = error.message.includes('ticket_not_found') || error.message.includes('ticket_verification_failed')
        ? 'Nomor tiket atau nomor telepon tidak cocok. Periksa kembali data pada bukti keluhan.'
        : error.message.includes('ticket_already_claimed')
          ? 'Tiket ini sudah terhubung dengan akun customer lain.'
          : 'Tiket belum dapat dihubungkan. Pastikan data benar atau hubungi Customer Service.';
      throw new AppError('validation', message);
    }
    revalidatePath('/customer');
    return { ok: true, message: 'Tiket berhasil dihubungkan ke akun Anda.' };
  });
}
