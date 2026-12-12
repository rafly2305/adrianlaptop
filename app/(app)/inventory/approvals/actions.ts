'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAction } from '@/lib/context';
import { mutate } from '@/lib/db';
import { parse, safe, uuid, type ActionState } from '@/lib/action';

const done = (message: string): ActionState => ({ ok: true, message });

export async function decideStockOutAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('approvals.view');
    const v = parse(z.object({ id: uuid, decision: z.enum(['approve', 'reject']), note: z.string().max(300).optional() }), fd);
    await mutate('stockout_decide', () => ctx.sb.rpc('stockout_decide', { p_id: v.id, p_approve: v.decision === 'approve', p_note: v.note ?? null }));
    revalidatePath('/inventory', 'layout');
    return done(v.decision === 'approve' ? 'Disetujui. Stok berkurang dan tercatat di riwayat.' : 'Pengajuan ditolak. Stok tidak berubah.');
  });
}

export async function decidePartUseAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('approvals.view');
    const v = parse(z.object({ id: uuid, decision: z.enum(['approve', 'reject']), note: z.string().max(300).optional() }), fd);
    await mutate('part_use_decide', () => ctx.sb.rpc('part_use_decide', { p_part: v.id, p_approve: v.decision === 'approve', p_note: v.note ?? null }));
    revalidatePath('/inventory', 'layout');
    return done(v.decision === 'approve' ? 'Pemakaian spare part dikonfirmasi. Stok berkurang.' : 'Pemakaian spare part dibatalkan. Stok tidak berubah.');
  });
}
