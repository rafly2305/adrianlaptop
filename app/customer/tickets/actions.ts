'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { parse, safe, uuid, type ActionState } from '@/lib/action';
import { AppError } from '@/lib/errors';

/** Persetujuan/penolakan estimasi oleh pelanggan (disimpan sebagai bukti: waktu, nominal, versi, akun, catatan). */
export async function customerDecideEstimateAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({ ticket: uuid, estimate: uuid, decision: z.enum(['setuju', 'tolak']), note: z.string().max(500).optional() }), fd);
    if (v.decision === 'tolak' && (v.note ?? '').trim().length < 3) throw new AppError('validation', 'Isi alasan singkat penolakan.');
    const sb = await createClient();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new AppError('auth', 'Silakan login kembali.');
    const { error } = await sb.rpc('customer_decide_estimate', { p_estimate: v.estimate, p_approve: v.decision === 'setuju', p_note: v.note ?? null });
    if (error) throw error;
    revalidatePath(`/customer/tickets/${v.ticket}`); revalidatePath('/customer');
    return { ok: true, message: v.decision === 'setuju' ? 'Terima kasih. Persetujuan Anda tercatat dan teknisi akan memulai pekerjaan.' : 'Penolakan Anda tercatat. Laptop akan dikembalikan tanpa biaya diagnosis.' };
  });
}
