'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireAction, branchAllowed } from '@/lib/context';
import { mutate } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { parse, safe, uuid, type ActionState } from '@/lib/action';

const STATUS = z.enum(['baru', 'menunggu_teknisi', 'diproses', 'menunggu_spare_part', 'menunggu_pelanggan', 'selesai', 'ditolak']);

export async function createTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.create');
    const v = parse(z.object({
      branch_id: uuid, customer_name: z.string().min(2, 'Nama pelanggan wajib diisi.').max(120), customer_phone: z.string().min(8, 'Nomor telepon pelanggan wajib diisi.').max(30), customer_address: z.string().max(300).optional(),
      unit_ref: z.string().max(80).optional(), sale_ref: z.string().max(60).optional(),
      category: z.string().min(2, 'Pilih jenis keluhan').max(60), description: z.string().min(3, 'Deskripsi masalah wajib diisi').max(2000), eta: z.string().optional(), assigned_to: z.string().uuid().optional(),
    }), fd);
    if (!branchAllowed(ctx, v.branch_id)) throw new AppError('forbidden', 'Anda tidak memiliki akses ke cabang ini.');
    let unitId: string | null = null, saleId: string | null = null;
    if (v.unit_ref) {
      const ref = v.unit_ref.trim().toUpperCase().replace(/[%*,()\\]/g, '');
      const { data } = await ctx.sb.from('inventory_units').select('id').or(`serial_number.eq.${ref},internal_asset_code.eq.${ref}`).limit(2);
      if (!data || data.length !== 1) throw new AppError('validation', 'Unit tidak ditemukan. Periksa nomor seri / kode unit.');
      unitId = data[0].id;
    }
    if (v.sale_ref) {
      const { data } = await ctx.sb.from('sales').select('id').eq('invoice_no', v.sale_ref.trim()).maybeSingle();
      if (!data) throw new AppError('validation', 'Nomor transaksi tidak ditemukan.');
      saleId = data.id;
    } else if (unitId) {
      const { data } = await ctx.sb.from('sale_items').select('sale_id').eq('unit_id', unitId).eq('active', true).limit(1).maybeSingle();
      saleId = data?.sale_id ?? null;
    }
    const id = await mutate<string>('create_ticket', () => ctx.sb.rpc('create_ticket', {
      p_branch: v.branch_id, p_customer: { name: v.customer_name, phone: v.customer_phone, address: v.customer_address }, p_unit: unitId, p_sale: saleId,
      p_category: v.category, p_desc: v.description, p_eta: v.eta ?? null, p_assigned: v.assigned_to ?? null }));
    revalidatePath('/service');
    redirect(`/service/${id}`);
  });
}

export async function updateTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, status: STATUS.optional(), note: z.string().max(1000).optional(), kind: z.enum(['status', 'tindakan', 'komunikasi', 'catatan']).optional(), assigned_to: z.string().uuid().optional(), eta: z.string().optional(), resolution: z.string().max(1000).optional(), tech_notes: z.string().max(2000).optional() }), fd);
    await mutate('update_ticket', () => ctx.sb.rpc('update_ticket', { p_ticket: v.id, p_status: v.status ?? null, p_note: v.note ?? null, p_kind: v.kind === 'status' ? 'catatan' : v.kind ?? 'catatan', p_assigned: v.assigned_to ?? null, p_eta: v.eta ?? null, p_resolution: v.resolution ?? null, p_tech_notes: v.tech_notes ?? null }));
    revalidatePath(`/service/${v.id}`); revalidatePath('/service');
    return { ok: true, message: 'Tiket diperbarui.' };
  });
}

export async function decidePurchaseLinkAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.verify');
    const v = parse(z.object({ id: uuid, decision: z.enum(['approve', 'reject']), note: z.string().trim().min(5, 'Catatan verifikasi minimal 5 karakter.').max(1000) }), fd);
    const { error } = await ctx.sb.rpc('staff_decide_purchase_link', {
      p_request: v.id, p_approve: v.decision === 'approve', p_note: v.note,
    });
    if (error) throw new AppError('validation', error.message.includes('purchase_already_linked')
      ? 'Transaksi ini sudah terhubung ke akun customer lain. Perlu pemeriksaan manual.'
      : 'Keputusan verifikasi belum dapat disimpan. Periksa invoice dan data customer.');
    revalidatePath('/service/purchase-links');
    revalidatePath('/customer/warranty');
    return { ok: true, message: v.decision === 'approve' ? 'Pembelian berhasil dihubungkan ke akun customer.' : 'Permintaan penghubungan pembelian ditolak.' };
  });
}

export async function recordClaimIntakeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.verify');
    const v = parse(z.object({
      id: uuid,
      invoice_verified: z.enum(['yes','no']),
      identity_verified: z.enum(['yes','no']),
      unit_match_verified: z.enum(['yes','no']),
      unit_handed_over: z.enum(['yes','no']),
      physical_screen: z.string().max(100).optional(),
      physical_body: z.string().max(100).optional(),
      physical_hinge: z.string().max(100).optional(),
      physical_port: z.string().max(100).optional(),
      physical_liquid: z.string().max(100).optional(),
      physical_power: z.string().max(100).optional(),
      condition_notes: z.string().max(2000).optional(),
      accessories: z.string().max(500).optional(),
      customer_statement: z.string().max(2000).optional(),
      initial_assessment: z.string().max(2000).optional(),
      assigned_to: z.string().uuid().optional(),
      customer_update: z.string().max(1000).optional(),
    }), fd);
    const physical = {
      layar: v.physical_screen ?? 'belum_diperiksa', bodi: v.physical_body ?? 'belum_diperiksa',
      engsel: v.physical_hinge ?? 'belum_diperiksa', port: v.physical_port ?? 'belum_diperiksa',
      indikasi_cairan: v.physical_liquid ?? 'belum_diperiksa', kondisi_menyala: v.physical_power ?? 'belum_diperiksa',
    };
    const accessories = (v.accessories ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const { error } = await ctx.sb.rpc('staff_record_claim_intake', {
      p_ticket: v.id, p_invoice_verified: v.invoice_verified === 'yes', p_identity_verified: v.identity_verified === 'yes',
      p_unit_match_verified: v.unit_match_verified === 'yes', p_unit_handed_over: v.unit_handed_over === 'yes',
      p_physical_check: physical, p_condition_notes: v.condition_notes ?? null, p_accessories: accessories,
      p_customer_statement: v.customer_statement ?? null, p_initial_assessment: v.initial_assessment ?? null, p_assigned: v.assigned_to ?? null, p_customer_update: v.customer_update ?? null,
    });
    if (error) throw new AppError('validation', 'Pemeriksaan awal belum dapat disimpan. Pastikan unit sudah diserahkan dan data verifikasi lengkap.');
    revalidatePath(`/service/${v.id}`); revalidatePath('/service');
    return { ok: true, message: v.unit_handed_over === 'yes' && v.invoice_verified === 'yes' && v.identity_verified === 'yes' && v.unit_match_verified === 'yes'
      ? 'Pemeriksaan awal selesai. Klaim masuk antrean teknisi.'
      : 'Pemeriksaan tersimpan. Klaim masih menunggu unit atau kelengkapan verifikasi.' };
  });
}

export async function recordClaimDiagnosisAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({
      id: uuid, summary: z.string().trim().min(5, 'Ringkasan diagnosis wajib diisi.').max(2000),
      cause: z.string().trim().min(3, 'Penyebab kerusakan wajib diisi.').max(1000),
      coverage: z.enum(['ditanggung','tidak_ditanggung','perlu_pemeriksaan_lanjutan']),
      estimate: z.string().optional(), note: z.string().max(1000).optional(),
    }), fd);
    const estimate = v.estimate ? Number(v.estimate) : null;
    if (estimate !== null && (!Number.isFinite(estimate) || estimate < 0)) throw new AppError('validation', 'Estimasi biaya tidak valid.');
    const { error } = await ctx.sb.rpc('staff_record_claim_diagnosis', {
      p_ticket: v.id, p_summary: v.summary, p_damage_cause: v.cause,
      p_coverage: v.coverage, p_paid_estimate: estimate, p_note: v.note ?? null,
    });
    if (error) throw new AppError('validation', 'Diagnosis belum dapat disimpan. Pastikan pemeriksaan awal dan penerimaan unit sudah selesai.');
    revalidatePath(`/service/${v.id}`); revalidatePath('/service');
    return { ok: true, message: v.coverage === 'ditanggung' ? 'Diagnosis tersimpan. Perbaikan garansi dapat dilanjutkan.'
      : v.coverage === 'tidak_ditanggung' ? 'Diagnosis tersimpan. Menunggu keputusan customer atas penawaran servis.'
      : 'Diagnosis tersimpan. Pemeriksaan lanjutan diperlukan.' };
  });
}

export async function updateClaimProgressAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({
      id: uuid,
      status: z.enum(['pemeriksaan_lanjutan','menunggu_spare_part','sedang_diperbaiki','pengujian_hasil','siap_diambil','selesai','ditolak','dibatalkan']),
      note: z.string().trim().min(3, 'Catatan perkembangan wajib diisi.').max(1000),
      eta: z.string().optional(), resolution: z.string().max(2000).optional(), test_result: z.string().max(2000).optional(),
    }), fd);
    const { error } = await ctx.sb.rpc('staff_update_claim_progress', {
      p_ticket: v.id, p_status: v.status, p_note: v.note, p_eta: v.eta ?? null,
      p_resolution: v.resolution ?? null, p_test_result: v.test_result ?? null,
    });
    if (error) throw new AppError('validation', 'Perkembangan klaim belum dapat disimpan. Periksa persyaratan status dan catatan.');
    revalidatePath(`/service/${v.id}`); revalidatePath('/service');
    return { ok: true, message: 'Perkembangan klaim berhasil diperbarui.' };
  });
}

export async function rejectClaimIntakeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.verify');
    const v = parse(z.object({ id: uuid, reason: z.string().trim().min(5, 'Alasan penolakan wajib diisi.').max(1000) }), fd);
    const { error } = await ctx.sb.rpc('staff_reject_claim_intake', { p_ticket: v.id, p_reason: v.reason });
    if (error) throw new AppError('validation', 'Klaim belum dapat ditolak. Periksa status tiket dan alasan penolakan.');
    revalidatePath(`/service/${v.id}`); revalidatePath('/service');
    return { ok: true, message: 'Klaim ditolak pada tahap verifikasi Customer Service.' };
  });
}
