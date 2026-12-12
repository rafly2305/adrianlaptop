'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireAction, type Ctx } from '@/lib/context';
import { mutate } from '@/lib/db';
import { jsonField, parse, safe, uuid, type ActionState } from '@/lib/action';

const refresh = (invoice?: string, ticket?: string) => {
  revalidatePath('/cashier'); revalidatePath('/service');
  if (invoice) revalidatePath(`/cashier/${invoice}`);
  if (ticket) revalidatePath(`/service/${ticket}`);
};
const rpc = (ctx: Ctx, fn: string, args: Record<string, unknown>) => mutate(fn, () => ctx.sb.rpc(fn, args));

export async function createInvoiceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('cashier.manage');
    const v = parse(z.object({ ticket: uuid }), fd);
    const id = await mutate<string>('svc_create_invoice', () => ctx.sb.rpc('svc_create_invoice', { p_ticket: v.ticket }));
    refresh(id, v.ticket);
    redirect(`/cashier/${id}`);
  });
}

const itemSchema = z.array(z.object({
  kind: z.enum(['jasa', 'sparepart'], { message: 'Jenis rincian tidak valid.' }),
  description: z.string().trim().min(2, 'Nama rincian minimal 2 karakter.').max(200),
  qty: z.coerce.number().positive('Jumlah harus lebih dari 0.').max(10000),
  unit_price: z.coerce.number().min(0, 'Harga tidak boleh negatif.').max(1_000_000_000),
})).min(1, 'Isi minimal satu baris rincian.').max(60);

/** CS/Kasir mengoreksi rincian DRAF invoice (sebelum terbit). Perubahan dicatat beserta alasan & petugas. */
export async function updateInvoiceItemsAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('cashier.manage');
    const v = parse(z.object({ invoice: uuid, ticket: uuid, reason: z.string().trim().min(3, 'Alasan koreksi minimal 3 karakter.').max(300) }), fd);
    const items = jsonField(fd, 'items', itemSchema);
    await rpc(ctx, 'svc_update_invoice_items', { p_invoice: v.invoice, p_items: items, p_reason: v.reason });
    refresh(v.invoice, v.ticket);
    return { ok: true, message: 'Rincian invoice diperbarui.' };
  });
}

/** Menerbitkan invoice: PPN dihitung dari pengaturan saat ini dan disimpan sebagai snapshot. */
export async function issueInvoiceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('cashier.manage');
    const v = parse(z.object({ invoice: uuid, ticket: uuid }), fd);
    await rpc(ctx, 'svc_issue_invoice', { p_invoice: v.invoice });
    refresh(v.invoice, v.ticket);
    return { ok: true, message: 'Invoice diterbitkan. Pelanggan dapat membayar.' };
  });
}

export async function recordPaymentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('cashier.manage');
    const v = parse(z.object({
      invoice: uuid, ticket: uuid, request: uuid, amount: z.coerce.number().positive('Nominal harus lebih dari 0.').max(1_000_000_000),
      method: z.string().min(2, 'Pilih metode pembayaran.'), reference: z.string().max(120).optional(),
      tendered: z.coerce.number().positive().max(1_000_000_000).optional(), confirmed: z.literal('yes').optional(),
    }), fd);
    await rpc(ctx, 'svc_record_payment', { p_invoice: v.invoice, p_amount: v.amount, p_method: v.method, p_reference: v.reference ?? null,
      p_tendered: v.tendered ?? null, p_confirmed: v.confirmed === 'yes', p_request: v.request });
    refresh(v.invoice, v.ticket);
    return { ok: true, message: 'Pembayaran dicatat.' };
  });
}

export async function reversePaymentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('cashier.reverse');
    const v = parse(z.object({ invoice: uuid, ticket: uuid, payment: uuid, reason: z.string().trim().min(5, 'Alasan reversal minimal 5 karakter.').max(500) }), fd);
    await rpc(ctx, 'svc_reverse_payment', { p_payment: v.payment, p_reason: v.reason });
    refresh(v.invoice, v.ticket);
    return { ok: true, message: 'Pembayaran direversal.' };
  });
}

export async function voidInvoiceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('cashier.reverse');
    const v = parse(z.object({ invoice: uuid, ticket: uuid, reason: z.string().trim().min(5, 'Alasan pembatalan minimal 5 karakter.').max(500) }), fd);
    await rpc(ctx, 'svc_void_invoice', { p_invoice: v.invoice, p_reason: v.reason });
    refresh(v.invoice, v.ticket);
    return { ok: true, message: 'Invoice dibatalkan.' };
  });
}
