'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireAction, branchAllowed } from '@/lib/context';
import { mutate } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { parse, safe, uuid, type ActionState } from '@/lib/action';

export async function createOpnameAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('inventory.count');
    const v = parse(z.object({ branch_id: uuid, note: z.string().max(300).optional() }), fd);
    if (!branchAllowed(ctx, v.branch_id)) throw new AppError('forbidden', 'Anda tidak memiliki akses ke cabang ini.');
    const id = await mutate<string>('opname_create', () => ctx.sb.rpc('opname_create', { p_branch: v.branch_id, p_note: v.note ?? null }));
    revalidatePath('/inventory/opname');
    redirect(`/inventory/opname/${id}`);
  });
}

/** Simpan hitungan fisik. intent=submit: simpan lalu kirim ke PIC (stok belum berubah). */
export async function saveOpnameAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('inventory.count');
    const id = parse(z.object({ id: uuid }), fd).id;
    const items: { id: string; physical: number; reason: string }[] = [];
    for (const raw of fd.getAll('item_id')) {
      const iid = String(raw);
      if (!z.string().uuid().safeParse(iid).success) continue;
      const physical = fd.get(`kind_${iid}`) === 'unit' ? (fd.get(`found_${iid}`) === 'on' ? 1 : 0) : Number(fd.get(`phys_${iid}`));
      if (!Number.isInteger(physical) || physical < 0) throw new AppError('validation', 'Jumlah fisik harus bilangan bulat ≥ 0.');
      items.push({ id: iid, physical, reason: String(fd.get(`why_${iid}`) ?? '').slice(0, 300) });
    }
    await mutate('opname_save', () => ctx.sb.rpc('opname_save', { p_id: id, p_items: items }));
    if (fd.get('intent') === 'submit') {
      await mutate('opname_submit', () => ctx.sb.rpc('opname_submit', { p_id: id }));
      revalidatePath('/inventory', 'layout');
      return { ok: true, message: 'Hitungan dikirim ke Admin/PIC untuk diverifikasi. Stok belum berubah sampai disetujui.' };
    }
    revalidatePath(`/inventory/opname/${id}`);
    return { ok: true, message: 'Hitungan disimpan.' };
  });
}

export async function cancelOpnameAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('inventory.count');
    const id = parse(z.object({ id: uuid }), fd).id;
    await mutate('opname_cancel', () => ctx.sb.rpc('opname_cancel', { p_id: id }));
    revalidatePath('/inventory/opname');
    redirect('/inventory/opname');
  });
}

/** Admin/PIC memverifikasi dan menyetujui: penyesuaian stok baru dibuat di sini. */
export async function confirmOpnameAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('approvals.view');
    const id = parse(z.object({ id: uuid }), fd).id;
    await mutate('opname_confirm', () => ctx.sb.rpc('opname_confirm', { p_id: id }));
    revalidatePath('/inventory', 'layout');
    return { ok: true, message: 'Penyesuaian disetujui. Stok sistem diperbarui dan riwayat tersimpan.' };
  });
}

export async function returnOpnameAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('approvals.view');
    const v = parse(z.object({ id: uuid, note: z.string().min(3, 'Isi alasan pengembalian (minimal 3 karakter)').max(300) }), fd);
    await mutate('opname_return', () => ctx.sb.rpc('opname_return', { p_id: v.id, p_note: v.note }));
    revalidatePath('/inventory', 'layout');
    return { ok: true, message: 'Hitungan dikembalikan ke Sales untuk diperbaiki.' };
  });
}
