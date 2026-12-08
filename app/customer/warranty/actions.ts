'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { parse, safe, type ActionState } from '@/lib/action';
import { AppError } from '@/lib/errors';

export async function requestPurchaseLinkAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({
      invoice_no: z.string().trim().min(5, 'Nomor invoice wajib diisi.').max(80),
      buyer_name: z.string().trim().min(3, 'Nama pembeli wajib diisi.').max(120),
      buyer_phone: z.string().trim().min(8, 'Nomor telepon tidak valid.').max(30),
      note: z.string().trim().max(500).optional(),
    }), fd);
    const sb = await createClient();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new AppError('auth', 'Silakan login kembali.');
    const { error } = await sb.rpc('customer_request_purchase_link', {
      p_invoice_no: v.invoice_no, p_buyer_name: v.buyer_name, p_buyer_phone: v.buyer_phone, p_note: v.note ?? null,
    });
    if (error) {
      const message = error.message.includes('purchase_link_pending')
        ? 'Permintaan untuk invoice ini masih menunggu verifikasi Customer Service.'
        : 'Permintaan belum dapat dikirim. Periksa data dan coba kembali.';
      throw new AppError('validation', message);
    }
    revalidatePath('/customer/warranty');
    return { ok: true, message: 'Permintaan penghubungan pembelian dikirim. Customer Service akan memeriksa nota dan identitas Anda.' };
  });
}

export async function createWarrantyClaimAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({
      unit_id: z.string().uuid('Unit laptop tidak valid.'),
      category: z.string().trim().min(2, 'Pilih jenis kerusakan.').max(80),
      description: z.string().trim().min(5, 'Jelaskan kronologi kerusakan minimal 5 karakter.').max(2000),
    }), fd);
    const sb = await createClient();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new AppError('auth', 'Silakan login kembali.');
    const { data, error } = await sb.rpc('customer_create_warranty_claim', {
      p_unit: v.unit_id, p_category: v.category, p_description: v.description,
    });
    if (error) {
      const message = error.message.includes('warranty_expired') ? 'Masa garansi laptop sudah berakhir.'
        : error.message.includes('warranty_unverified') ? 'Data garansi belum dapat diverifikasi. Hubungi Customer Service.'
        : error.message.includes('claim_already_open') ? 'Masih ada klaim aktif untuk laptop ini. Pantau klaim sebelumnya di dashboard.'
        : error.message.includes('unit_not_owned') ? 'Laptop belum terhubung dengan akun Anda.'
        : 'Pengajuan klaim belum dapat dibuat. Hubungi Customer Service jika masalah berlanjut.';
      throw new AppError('validation', message);
    }
    revalidatePath('/customer');
    revalidatePath('/customer/warranty');
    redirect(`/customer/tickets/${data}`);
  });
}

export async function customerPaidServiceDecisionAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({ ticket_id: z.string().uuid(), decision: z.enum(['setuju', 'menolak']) }), fd);
    const sb = await createClient();
    const { error } = await sb.rpc('customer_decide_paid_service', { p_ticket: v.ticket_id, p_approve: v.decision === 'setuju' });
    if (error) throw new AppError('validation', 'Keputusan belum dapat disimpan. Muat ulang halaman dan coba kembali.');
    revalidatePath('/customer');
    revalidatePath(`/customer/tickets/${v.ticket_id}`);
    return { ok: true, message: v.decision === 'setuju' ? 'Anda menyetujui penawaran servis.' : 'Anda menolak penawaran servis.' };
  });
}

export async function cancelWarrantyClaimAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const v = parse(z.object({ ticket_id: z.string().uuid() }), fd);
    const sb = await createClient();
    const { error } = await sb.rpc('customer_cancel_warranty_claim', { p_ticket: v.ticket_id });
    if (error) throw new AppError('validation', 'Pengajuan tidak dapat dibatalkan. Unit mungkin sudah diterima atau status klaim telah berubah.');
    revalidatePath('/customer');
    revalidatePath(`/customer/tickets/${v.ticket_id}`);
    return { ok: true, message: 'Pengajuan klaim berhasil dibatalkan.' };
  });
}
