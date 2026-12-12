'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireAction, branchAllowed } from '@/lib/context';
import { mutate } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { parse, safe, uuid, type ActionState } from '@/lib/action';

const ok = (message: string): ActionState => ({ ok: true, message });
const note = z.string().max(300).optional();
const reason = z.string().min(3, 'Isi alasan (minimal 3 karakter)').max(300);
const refresh = (id?: string) => { revalidatePath('/inventory', 'layout'); if (id) revalidatePath(`/inventory/procurement/${id}`); };

/** Baris barang dari form: item_product_N + item_qty_N + item_note_N. */
function readItems(fd: FormData) {
  const items: { product_id: string; qty: number; note?: string }[] = [];
  for (let i = 0; i < 20; i++) {
    const pid = String(fd.get(`item_product_${i}`) ?? '');
    const qty = Number(fd.get(`item_qty_${i}`) ?? 0);
    if (!pid) continue;
    if (!z.string().uuid().safeParse(pid).success) throw new AppError('validation', 'Barang tidak valid.');
    if (!Number.isInteger(qty) || qty < 1) throw new AppError('validation', 'Jumlah barang minimal 1 (bilangan bulat).');
    const n = String(fd.get(`item_note_${i}`) ?? '').trim().slice(0, 200);
    items.push({ product_id: pid, qty, ...(n ? { note: n } : {}) });
  }
  if (!items.length) throw new AppError('validation', 'Pilih minimal satu barang.');
  return items;
}

/** Sales melaporkan kebutuhan; PIC/Super Admin dapat langsung mengajukan (submit=1). */
export async function reportNeedAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('stock.request');
    const v = parse(z.object({ branch_id: uuid, note, submit: z.string().optional() }), fd);
    if (!branchAllowed(ctx, v.branch_id)) throw new AppError('forbidden', 'Anda tidak memiliki akses ke cabang ini.');
    const id = await mutate<string>('proc_report_need', () => ctx.sb.rpc('proc_report_need', { p_branch: v.branch_id, p_items: readItems(fd), p_note: v.note ?? null, p_submit: v.submit === '1' }));
    refresh();
    redirect(`/inventory/procurement/${id}`);
  });
}

export async function submitProcurementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('procurement.manage');
    const v = parse(z.object({ id: uuid, note, replace: z.string().optional() }), fd);
    await mutate('proc_submit', () => ctx.sb.rpc('proc_submit', { p_order: v.id, p_items: v.replace === '1' ? readItems(fd) : null, p_note: v.note ?? null }));
    refresh(v.id);
    return ok('Pengajuan pengadaan dibuat dan menunggu persetujuan.');
  });
}

export async function decideProcurementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('procurement.approve');
    const v = parse(z.object({ id: uuid, decision: z.enum(['approve', 'reject']), note }), fd);
    await mutate('proc_decide', () => ctx.sb.rpc('proc_decide', { p_order: v.id, p_approve: v.decision === 'approve', p_note: v.note ?? null }));
    refresh(v.id);
    return ok(v.decision === 'approve' ? 'Pengadaan disetujui.' : 'Pengadaan ditolak.');
  });
}

export async function orderProcurementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('procurement.manage');
    const v = parse(z.object({ id: uuid, supplier_id: uuid, doc_ref: z.string().min(2, 'Nomor dokumen pesanan (PO) wajib diisi').max(80), note }), fd);
    const lines: { item_id: string; qty: number; unit_cost: number }[] = [];
    for (const raw of fd.getAll('item_id')) {
      const iid = String(raw);
      const cost = Number(fd.get(`cost_${iid}`)), qty = Number(fd.get(`qty_${iid}`));
      if (!z.string().uuid().safeParse(iid).success) continue;
      if (!Number.isFinite(cost) || cost < 0 || fd.get(`cost_${iid}`) === '') throw new AppError('validation', 'Harga modal wajib diisi untuk semua barang.');
      if (!Number.isInteger(qty) || qty < 1) throw new AppError('validation', 'Jumlah pesanan minimal 1.');
      lines.push({ item_id: iid, qty, unit_cost: cost });
    }
    await mutate('proc_order', () => ctx.sb.rpc('proc_order', { p_order: v.id, p_supplier: v.supplier_id, p_doc_ref: v.doc_ref, p_lines: lines, p_note: v.note ?? null }));
    refresh(v.id);
    return ok('Pesanan diteruskan ke supplier. Stok belum bertambah sampai barang diterima dan diverifikasi.');
  });
}

export async function shipProcurementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('procurement.manage');
    const v = parse(z.object({ id: uuid, info: z.string().min(3, 'Isi informasi pengiriman').max(300), eta: z.string().optional() }), fd);
    await mutate('proc_ship', () => ctx.sb.rpc('proc_ship', { p_order: v.id, p_info: v.info, p_eta: v.eta || null }));
    refresh(v.id);
    return ok('Informasi pengiriman supplier tercatat.');
  });
}

export async function arriveProcurementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('procurement.manage');
    const v = parse(z.object({ id: uuid, note }), fd);
    await mutate('proc_arrive', () => ctx.sb.rpc('proc_arrive', { p_order: v.id, p_note: v.note ?? null }));
    refresh(v.id);
    return ok('Kedatangan dicatat. Sales Toko dapat mulai memeriksa dan menginput penerimaan.');
  });
}

export async function cancelProcurementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('procurement.manage');
    const v = parse(z.object({ id: uuid, reason }), fd);
    await mutate('proc_cancel', () => ctx.sb.rpc('proc_cancel', { p_order: v.id, p_reason: v.reason }));
    refresh(v.id);
    return ok('Pengadaan dibatalkan.');
  });
}

export async function closeProcurementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('procurement.manage');
    const v = parse(z.object({ id: uuid, reason }), fd);
    await mutate('proc_close', () => ctx.sb.rpc('proc_close', { p_order: v.id, p_reason: v.reason }));
    refresh(v.id);
    return ok('Pesanan ditutup. Stok tidak berubah.');
  });
}

export async function saveSupplierAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('procurement.manage');
    const v = parse(z.object({ id: z.string().uuid().optional(), name: z.string().min(2, 'Nama supplier minimal 2 karakter').max(120), contact: z.string().max(120).optional(), phone: z.string().max(40).optional(), address: z.string().max(300).optional() }), fd);
    await mutate('supplier_save', () => ctx.sb.rpc('supplier_save', { p_id: v.id ?? null, p_name: v.name, p_contact: v.contact ?? null, p_phone: v.phone ?? null, p_address: v.address ?? null, p_active: true }));
    refresh();
    return ok('Supplier tersimpan.');
  });
}

/* ---------- Penerimaan barang ---------- */
export async function startReceiptAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('receipt.input');
    const v = parse(z.object({ order_id: uuid }), fd);
    const id = await mutate<string>('receipt_start', () => ctx.sb.rpc('receipt_start', { p_order: v.order_id }));
    refresh(v.order_id);
    redirect(`/inventory/receipts/${id}`);
  });
}

type Line = { order_item_id: string; serial?: string; accepted?: number; rejected?: number; condition?: string; spec_ok?: boolean; complete_ok?: boolean; discrepancy?: string; note?: string };
const COND = ['baru', 'bekas_baik', 'bekas_cukup', 'perlu_perbaikan', 'belum_diperiksa'];
const DISC = ['rusak', 'tidak_sesuai', 'spesifikasi_beda', 'tidak_lengkap', 'lainnya'];

function readLines(fd: FormData): Line[] {
  const lines: Line[] = [];
  for (const raw of fd.getAll('oi')) {
    const [oid, kind, countStr] = String(raw).split('|');
    if (!z.string().uuid().safeParse(oid).success) continue;
    if (kind === 'serialized') {
      for (let k = 0; k < Number(countStr); k++) {
        const p = `ln_${oid}_${k}_`;
        const result = String(fd.get(p + 'result') ?? 'skip');
        if (result === 'skip') continue;
        const cond = String(fd.get(p + 'cond') ?? 'baru');
        const disc = String(fd.get(p + 'disc') ?? '');
        if (!COND.includes(cond)) throw new AppError('validation', 'Kondisi tidak valid.');
        const l: Line = { order_item_id: oid, serial: String(fd.get(p + 'serial') ?? '').trim(), condition: cond, spec_ok: fd.get(p + 'spec') === 'on', complete_ok: fd.get(p + 'comp') === 'on', note: String(fd.get(p + 'note') ?? '').trim().slice(0, 200) };
        if (result === 'accept') l.accepted = 1;
        else { l.rejected = 1; if (!DISC.includes(disc)) throw new AppError('validation', 'Pilih jenis ketidaksesuaian untuk unit yang ditolak.'); l.discrepancy = disc; }
        lines.push(l);
      }
    } else {
      const acc = Number(fd.get(`q_${oid}_acc`) || 0), rej = Number(fd.get(`q_${oid}_rej`) || 0);
      if (!Number.isInteger(acc) || !Number.isInteger(rej) || acc < 0 || rej < 0) throw new AppError('validation', 'Jumlah harus bilangan bulat ≥ 0.');
      if (acc + rej === 0) continue;
      const disc = String(fd.get(`q_${oid}_disc`) ?? '');
      if (rej > 0 && !DISC.includes(disc)) throw new AppError('validation', 'Pilih jenis ketidaksesuaian untuk barang yang ditolak.');
      lines.push({ order_item_id: oid, accepted: acc, rejected: rej, condition: 'baru', discrepancy: rej > 0 ? disc : undefined, note: String(fd.get(`q_${oid}_note`) ?? '').trim().slice(0, 200) });
    }
  }
  return lines;
}

export async function saveReceiptAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('receipt.input');
    const v = parse(z.object({ id: uuid, delivery_note: z.string().max(80).optional(), invoice: z.string().max(80).optional(), intent: z.string().optional() }), fd);
    await mutate('receipt_save', () => ctx.sb.rpc('receipt_save', { p_receipt: v.id, p_lines: readLines(fd), p_delivery_note: v.delivery_note ?? null, p_invoice: v.invoice ?? null }));
    if (v.intent === 'submit') {
      await mutate('receipt_submit', () => ctx.sb.rpc('receipt_submit', { p_receipt: v.id }));
      refresh(); revalidatePath(`/inventory/receipts/${v.id}`);
      return ok('Hasil pemeriksaan dikirim ke Admin/PIC. Stok belum bertambah sampai diverifikasi.');
    }
    revalidatePath(`/inventory/receipts/${v.id}`);
    return ok('Hasil pemeriksaan disimpan (belum dikirim).');
  });
}

export async function verifyReceiptAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('receipt.verify');
    const v = parse(z.object({ id: uuid, note }), fd);
    await mutate('receipt_verify', () => ctx.sb.rpc('receipt_verify', { p_receipt: v.id, p_note: v.note ?? null }));
    refresh(); revalidatePath(`/inventory/receipts/${v.id}`);
    return ok('Penerimaan terverifikasi. Barang yang sesuai kini masuk stok tersedia.');
  });
}

export async function returnReceiptAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireAction('receipt.verify');
    const v = parse(z.object({ id: uuid, note: reason }), fd);
    await mutate('receipt_return', () => ctx.sb.rpc('receipt_return', { p_receipt: v.id, p_note: v.note }));
    refresh(); revalidatePath(`/inventory/receipts/${v.id}`);
    return ok('Penerimaan dikembalikan ke Sales untuk diperbaiki.');
  });
}
