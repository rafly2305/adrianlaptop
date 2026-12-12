'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireAction, branchAllowed, type Ctx } from '@/lib/context';
import { mutate } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { jsonField, parse, safe, uuid, type ActionState } from '@/lib/action';
import { photoFiles, uploadServicePhotos } from '@/lib/service-photos';
import { QC_ITEMS } from '@/lib/labels';

const rpc = (ctx: Ctx, fn: string, args: Record<string, unknown>) => mutate(fn, () => ctx.sb.rpc(fn, args));
const refresh = (id?: string) => { if (id) revalidatePath(`/service/${id}`); revalidatePath('/service'); revalidatePath('/technician'); revalidatePath('/cashier'); };
const ok = (message: string): ActionState => ({ ok: true, message });
const num = z.coerce.number();
const itemRows = z.array(z.object({
  kind: z.enum(['jasa', 'sparepart']), description: z.string().trim().min(2, 'Nama jasa/spare part wajib diisi.').max(200),
  qty: num.positive('Jumlah harus lebih dari 0.').max(9999), unit_price: num.min(0, 'Harga tidak boleh negatif.').max(1_000_000_000),
})).min(1, 'Isi minimal satu baris rincian.').max(50);

/** Pastikan tiket terlihat oleh pengguna (RLS) sebelum mengunggah foto. */
async function assertTicketVisible(ctx: Ctx, id: string) {
  const { data } = await ctx.sb.from('service_tickets').select('id').eq('id', id).maybeSingle();
  if (!data) throw new AppError('forbidden', 'Tiket tidak ditemukan atau bukan kewenangan Anda.');
}

// ============ Customer Service ============
export async function createWalkinAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.create');
    const v = parse(z.object({
      branch_id: uuid, type: z.enum(['servis_berbayar', 'klaim_garansi']),
      customer_name: z.string().min(2, 'Nama pelanggan wajib diisi.').max(120), customer_phone: z.string().min(8, 'Nomor telepon wajib diisi.').max(30), customer_address: z.string().max(300).optional(),
      origin: z.enum(['toko_lain', 'pribadi']).optional(), brand: z.string().max(80).optional(), model: z.string().max(120).optional(), serial: z.string().max(80).optional(),
      unit_ref: z.string().max(80).optional(), category: z.string().min(2, 'Pilih jenis keluhan.').max(60), description: z.string().min(3, 'Keluhan wajib diisi.').max(2000),
      condition_notes: z.string().max(2000).optional(), accessories: z.string().max(500).optional(), receipt_notes: z.string().max(1000).optional(),
      screen: z.string().max(60).optional(), body: z.string().max(60).optional(), keyboard: z.string().max(60).optional(), ports: z.string().max(60).optional(),
      assigned_to: z.string().uuid().optional(), cs_assessment: z.string().max(2000).optional(),
    }), fd);
    if (!branchAllowed(ctx, v.branch_id)) throw new AppError('forbidden', 'Anda tidak memiliki akses ke cabang ini.');
    let unitId: string | null = null;
    if (v.unit_ref) {
      const ref = v.unit_ref.trim().toUpperCase().replace(/[%*,()\\]/g, '');
      const { data } = await ctx.sb.from('inventory_units').select('id').or(`serial_number.eq.${ref},internal_asset_code.eq.${ref}`).limit(2);
      if (!data || data.length !== 1) throw new AppError('validation', 'Unit tidak ditemukan. Periksa nomor seri / kode unit.');
      unitId = data[0].id;
    }
    if (v.type === 'servis_berbayar' && !v.condition_notes?.trim()) throw new AppError('validation', 'Isi kondisi fisik laptop saat diterima.');
    const receipt = v.type === 'servis_berbayar' ? {
      condition_notes: v.condition_notes, notes: v.receipt_notes ?? null,
      accessories: (v.accessories ?? '').split(',').map((x) => x.trim()).filter(Boolean),
      physical_check: { layar: v.screen ?? 'belum_diperiksa', bodi: v.body ?? 'belum_diperiksa', keyboard: v.keyboard ?? 'belum_diperiksa', port: v.ports ?? 'belum_diperiksa' },
    } : null;
    const files = photoFiles(fd);
    const id = await mutate<string>('svc_create_walkin', () => ctx.sb.rpc('svc_create_walkin', {
      p_branch: v.branch_id, p_customer: { name: v.customer_name, phone: v.customer_phone, address: v.customer_address }, p_type: v.type,
      p_device: { origin: v.origin ?? 'toko_lain', brand: v.brand, model: v.model, serial: v.serial }, p_unit: unitId,
      p_category: v.category, p_desc: v.description, p_receipt: receipt, p_assigned: v.assigned_to ?? null }));
    if (v.cs_assessment?.trim()) await ctx.sb.rpc('svc_set_cs_assessment', { p_ticket: id, p_text: v.cs_assessment });
    if (files.length && receipt) {
      const photos = await uploadServicePhotos(id, files);
      await ctx.sb.rpc('svc_attach_receipt_photos', { p_ticket: id, p_photos: photos });
    }
    refresh(id);
    redirect(`/service/${id}`);
  });
}

export async function receiveUnitAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({
      id: uuid, condition_notes: z.string().min(3, 'Isi kondisi fisik laptop saat diterima.').max(2000), accessories: z.string().max(500).optional(), notes: z.string().max(1000).optional(),
      screen: z.string().max(60).optional(), body: z.string().max(60).optional(), keyboard: z.string().max(60).optional(), ports: z.string().max(60).optional(),
      origin: z.enum(['adrian', 'toko_lain', 'pribadi']).optional(), brand: z.string().max(80).optional(), model: z.string().max(120).optional(), serial: z.string().max(80).optional(),
      assigned_to: z.string().uuid().optional(), cs_assessment: z.string().max(2000).optional(), confirm: z.literal('yes', { errorMap: () => ({ message: 'Centang konfirmasi bahwa laptop sudah diterima secara fisik.' }) }),
    }), fd);
    await assertTicketVisible(ctx, v.id);
    const photos = await uploadServicePhotos(v.id, photoFiles(fd));
    await rpc(ctx, 'svc_receive_unit', { p_ticket: v.id, p_assigned: v.assigned_to ?? null, p_receipt: {
      condition_notes: v.condition_notes, notes: v.notes ?? null, photos,
      accessories: (v.accessories ?? '').split(',').map((x) => x.trim()).filter(Boolean),
      physical_check: { layar: v.screen ?? 'belum_diperiksa', bodi: v.body ?? 'belum_diperiksa', keyboard: v.keyboard ?? 'belum_diperiksa', port: v.ports ?? 'belum_diperiksa' },
      device: { origin: v.origin, brand: v.brand, model: v.model, serial: v.serial } } });
    if (v.cs_assessment?.trim()) await ctx.sb.rpc('svc_set_cs_assessment', { p_ticket: v.id, p_text: v.cs_assessment });
    refresh(v.id);
    return ok('Penerimaan unit dicatat. Tiket diteruskan ke antrean teknisi.');
  });
}

export async function classifyTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, note: z.string().max(500).optional() }), fd);
    await rpc(ctx, 'svc_classify_ticket', { p_ticket: v.id, p_note: v.note ?? null });
    refresh(v.id);
    return ok('Keluhan diproses sebagai servis umum. Pelanggan diminta membawa laptop ke toko.');
  });
}

export async function assignTechnicianAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, tech: z.string().uuid().optional() }), fd);
    await rpc(ctx, 'svc_assign', { p_ticket: v.id, p_tech: v.tech ?? null });
    refresh(v.id);
    return ok('Penugasan teknisi diperbarui.');
  });
}

export async function addNoteAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.view');
    const v = parse(z.object({ id: uuid, kind: z.enum(['catatan', 'komunikasi']), note: z.string().trim().min(3, 'Catatan minimal 3 karakter.').max(1000) }), fd);
    await rpc(ctx, 'svc_add_note', { p_ticket: v.id, p_kind: v.kind, p_note: v.note });
    refresh(v.id);
    return ok(v.kind === 'komunikasi' ? 'Pesan untuk pelanggan dicatat.' : 'Catatan internal disimpan.');
  });
}

export async function decideWarrantyAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, decision: z.enum(['ditanggung', 'tidak_ditanggung', 'menunggu_verifikasi']), reason: z.string().trim().min(5, 'Alasan keputusan minimal 5 karakter.').max(1000) }), fd);
    await rpc(ctx, 'svc_decide_warranty', { p_ticket: v.id, p_decision: v.decision, p_reason: v.reason });
    refresh(v.id);
    return ok(v.decision === 'ditanggung' ? 'Klaim ditanggung garansi. Perbaikan dapat dimulai.' : v.decision === 'tidak_ditanggung'
      ? 'Klaim tidak ditanggung. Tiket yang sama dilanjutkan sebagai servis berbayar; teknisi membuat estimasi.' : 'Keputusan garansi ditunda.');
  });
}

export async function sendEstimateAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, estimate: uuid, note: z.string().max(1000).optional() }), fd);
    await rpc(ctx, 'svc_send_estimate', { p_estimate: v.estimate, p_customer_note: v.note ?? null });
    refresh(v.id);
    return ok('Estimasi dikirim ke portal pelanggan.');
  });
}

export async function recordEstimateDecisionAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, estimate: uuid, decision: z.enum(['setuju', 'tolak']), note: z.string().trim().min(3, 'Catat siapa dan bagaimana pelanggan memberi keputusan.').max(1000) }), fd);
    await rpc(ctx, 'svc_record_estimate_decision', { p_estimate: v.estimate, p_approve: v.decision === 'setuju', p_note: v.note });
    refresh(v.id);
    return ok(v.decision === 'setuju' ? 'Persetujuan pelanggan dicatat. Teknisi dapat mulai bekerja.' : 'Penolakan pelanggan dicatat.');
  });
}

export async function confirmNoChargeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid }), fd);
    await rpc(ctx, 'svc_confirm_no_charge', { p_ticket: v.id });
    refresh(v.id);
    return ok('Tiket tanpa tagihan. Laptop menunggu diambil pelanggan.');
  });
}

export async function prepareReturnAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid }), fd);
    await rpc(ctx, 'svc_prepare_return', { p_ticket: v.id });
    refresh(v.id);
    return ok('Laptop disiapkan untuk dikembalikan.');
  });
}

export async function cancelTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, reason: z.string().trim().min(5, 'Alasan pembatalan minimal 5 karakter.').max(1000) }), fd);
    await rpc(ctx, 'svc_cancel', { p_ticket: v.id, p_reason: v.reason });
    refresh(v.id);
    return ok('Tiket dibatalkan.');
  });
}

export async function handoverAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.handover');
    const v = parse(z.object({ id: uuid, received_by: z.string().trim().min(2, 'Isi nama penerima laptop.').max(120), note: z.string().max(500).optional(), waiver: z.string().max(500).optional() }), fd);
    await rpc(ctx, 'svc_handover', { p_ticket: v.id, p_received_by: v.received_by, p_note: v.note ?? null, p_waiver_reason: v.waiver ?? null });
    refresh(v.id);
    return ok('Serah terima dicatat. Tiket selesai.');
  });
}

// ============ Teknisi ============
export async function techStartAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({ id: uuid }), fd);
    await rpc(ctx, 'svc_tech_start', { p_ticket: v.id });
    refresh(v.id);
    return ok('Pemeriksaan dimulai.');
  });
}

export async function saveDiagnosisAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({
      id: uuid, complaint: z.string().max(1000).optional(), inspection_result: z.string().trim().min(3, 'Hasil pemeriksaan wajib diisi.').max(3000),
      est_days: z.string().optional(), recommendation: z.string().max(2000).optional(), customer_summary: z.string().max(1000).optional(), notes: z.string().max(2000).optional(),
      warranty_recommendation: z.enum(['ditanggung', 'tidak_ditanggung', 'perlu_pemeriksaan_lanjutan']).optional(),
    }), fd);
    const items = jsonField(fd, 'items', z.array(z.object({
      damage: z.string().trim().min(3, 'Nama kerusakan minimal 3 karakter.').max(300), cause: z.string().max(300).optional(), component: z.string().max(200).optional(), recommendation: z.string().max(500).optional(),
    })).min(1, 'Isi minimal satu kerusakan.').max(20));
    const days = v.est_days ? Math.floor(Number(v.est_days)) : null;
    if (days !== null && (!Number.isFinite(days) || days < 0 || days > 365)) throw new AppError('validation', 'Estimasi hari tidak valid.');
    await assertTicketVisible(ctx, v.id);
    const photos = await uploadServicePhotos(v.id, photoFiles(fd));
    await rpc(ctx, 'svc_save_diagnosis', { p_ticket: v.id, p_items: items.map((i) => ({ ...i, cause: i.cause || null, component: i.component || null, recommendation: i.recommendation || null })),
      p_report: { complaint: v.complaint, inspection_result: v.inspection_result, est_days: days, recommendation: v.recommendation, customer_summary: v.customer_summary, notes: v.notes, warranty_recommendation: v.warranty_recommendation, photos } });
    refresh(v.id);
    return ok('Diagnosis tersimpan.');
  });
}

export async function createEstimateAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({ id: uuid, est_days: z.string().optional(), note: z.string().max(1000).optional(), customer_note: z.string().max(1000).optional(), additional: z.enum(['yes', 'no']).optional(), reason: z.string().max(500).optional() }), fd);
    const items = jsonField(fd, 'items', itemRows);
    const days = v.est_days ? Math.floor(Number(v.est_days)) : null;
    if (days !== null && (!Number.isFinite(days) || days < 0 || days > 365)) throw new AppError('validation', 'Estimasi hari tidak valid.');
    await rpc(ctx, 'svc_create_estimate', { p_ticket: v.id, p_items: items, p_est_days: days, p_note: v.note ?? null, p_customer_note: v.customer_note ?? null, p_additional: v.additional === 'yes', p_reason: v.reason ?? null });
    refresh(v.id);
    return ok('Estimasi dibuat dan diteruskan ke Customer Service untuk diperiksa dan dikirim.');
  });
}

export async function techStatusAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({ id: uuid, to: z.enum(['menunggu_spare_part', 'sedang_diperbaiki', 'pengujian_hasil']), note: z.string().max(500).optional() }), fd);
    await rpc(ctx, 'svc_tech_status', { p_ticket: v.id, p_to: v.to, p_note: v.note ?? null });
    refresh(v.id);
    return ok(v.to === 'pengujian_hasil' ? 'Unit dikirim ke pengujian akhir (QC).' : v.to === 'menunggu_spare_part' ? 'Tiket menunggu spare part.' : 'Perbaikan dilanjutkan.');
  });
}

export async function logRepairAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({ id: uuid, action: z.string().trim().min(3, 'Tindakan perbaikan wajib diisi.').max(1000), started_at: z.string().optional(), finished_at: z.string().optional(), result: z.string().max(1000).optional(), obstacles: z.string().max(1000).optional() }), fd);
    const parts = jsonField(fd, 'parts', z.array(z.object({ product_id: z.union([z.literal(''), z.string().uuid()]).optional(), part_name: z.string().trim().max(200), qty: z.string().max(10).optional(), note: z.string().max(300).optional() })).max(30))
      .filter((p) => p.part_name).map((p) => ({ product_id: p.product_id || null, part_name: p.part_name, qty: Number(p.qty || 1), note: p.note || null }));
    if (parts.some((p) => p.product_id && !Number.isInteger(p.qty))) throw new AppError('validation', 'Jumlah spare part dari stok harus bilangan bulat.');
    if (parts.some((p) => !(p.qty > 0))) throw new AppError('validation', 'Jumlah spare part harus lebih dari 0.');
    const iso = (s?: string) => (s ? new Date(s).toISOString() : null);
    await assertTicketVisible(ctx, v.id);
    const photos = await uploadServicePhotos(v.id, photoFiles(fd));
    await rpc(ctx, 'svc_log_repair', { p_ticket: v.id, p_parts: parts, p_log: { action: v.action, started_at: iso(v.started_at), finished_at: iso(v.finished_at), result: v.result, obstacles: v.obstacles, photos } });
    refresh(v.id);
    return ok('Tindakan perbaikan dicatat.');
  });
}

export async function submitQcAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({ id: uuid, notes: z.string().max(1000).optional(), exception: z.string().max(500).optional() }), fd);
    const items = QC_ITEMS.map((i) => ({ key: i.key, label: i.label, result: z.enum(['lulus', 'tidak_lulus', 'tidak_diuji']).catch('tidak_diuji').parse(fd.get(`qc_${i.key}`)) }));
    const res = await mutate<string>('svc_submit_qc', () => ctx.sb.rpc('svc_submit_qc', { p_ticket: v.id, p_items: items, p_notes: v.notes ?? null, p_exception_reason: v.exception ?? null }));
    refresh(v.id);
    return ok(res === 'lulus' ? 'QC lulus. Laptop siap diambil.' : 'QC belum lulus. Tiket dikembalikan ke proses perbaikan.');
  });
}

// ============ Revisi: estimasi langsung CS, validasi teknisi, catatan CS, cetak ============
export async function csCreateEstimateAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, est_days: z.string().optional(), customer_note: z.string().max(1000).optional(), reason: z.string().max(500).optional() }), fd);
    const items = jsonField(fd, 'items', itemRows);
    const days = v.est_days ? Math.floor(Number(v.est_days)) : null;
    if (days !== null && (!Number.isFinite(days) || days < 0 || days > 365)) throw new AppError('validation', 'Estimasi hari tidak valid.');
    await rpc(ctx, 'svc_cs_create_estimate', { p_ticket: v.id, p_items: items, p_est_days: days, p_customer_note: v.customer_note ?? null, p_reason: v.reason ?? null });
    refresh(v.id);
    return ok('Estimasi awal dibuat dan disampaikan kepada pelanggan. Teknisi akan memvalidasi.');
  });
}

export async function validateEstimateAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.diagnose');
    const v = parse(z.object({ id: uuid, estimate: uuid, result: z.enum(['sesuai', 'tidak_sesuai']), note: z.string().trim().min(3, 'Catatan validasi minimal 3 karakter.').max(1000) }), fd);
    await rpc(ctx, 'svc_validate_estimate', { p_estimate: v.estimate, p_result: v.result, p_note: v.note });
    refresh(v.id);
    return ok(v.result === 'sesuai' ? 'Estimasi CS tervalidasi.' : 'Estimasi ditandai tidak sesuai. Buat estimasi revisi.');
  });
}

export async function setCsAssessmentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, text: z.string().trim().min(3, 'Catatan minimal 3 karakter.').max(2000) }), fd);
    await rpc(ctx, 'svc_set_cs_assessment', { p_ticket: v.id, p_text: v.text });
    refresh(v.id);
    return ok('Wawancara dan dugaan awal CS disimpan.');
  });
}

export async function setServiceWarrantyAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('service.write');
    const v = parse(z.object({ id: uuid, note: z.string().max(300).optional() }), fd);
    await rpc(ctx, 'svc_set_service_warranty', { p_ticket: v.id, p_note: v.note ?? '' });
    refresh(v.id);
    return ok('Informasi garansi servis disimpan.');
  });
}

/** Mencatat cetak (nota servis / struk) agar cetak ulang terlacak. Dipanggil dari tombol cetak sebelum jendela cetak dibuka. */
export async function logPrintAction(ticket: string, doc: 'nota_servis' | 'struk_pembayaran' | 'invoice_servis', payment: string | null, width: 58 | 80): Promise<number> {
  const ctx = await requireAction('service.handover');
  if (!/^[0-9a-f-]{36}$/i.test(ticket) || (payment && !/^[0-9a-f-]{36}$/i.test(payment))) throw new AppError('validation', 'Data cetak tidak valid.');
  const n = await mutate<number>('svc_log_print', () => ctx.sb.rpc('svc_log_print', { p_ticket: ticket, p_doc: doc, p_payment: payment, p_width: width }));
  revalidatePath(`/service/${ticket}`);
  return n;
}
