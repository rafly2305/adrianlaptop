export type ErrorKind = 'config' | 'db' | 'auth' | 'forbidden' | 'validation' | 'rpc';

export class AppError extends Error {
  kind: ErrorKind;
  constructor(kind: ErrorKind, message: string, public detail?: unknown) {
    super(message);
    this.kind = kind;
  }
}

const RPC_MESSAGES: Record<string, string> = {
  not_authenticated: 'Sesi berakhir. Silakan login kembali.',
  forbidden_role: 'Peran Anda tidak diizinkan melakukan tindakan ini.',
  forbidden_branch: 'Anda tidak memiliki akses ke lokasi ini.',
  branch_not_found: 'Lokasi tidak ditemukan atau tidak aktif.',
  product_not_found: 'Produk tidak ditemukan.',
  product_not_serialized: 'Produk ini dikelola per kuantitas, bukan per nomor seri.',
  product_not_quantity: 'Produk ini berseri; gunakan penerimaan unit.',
  serial_duplicate: 'Nomor seri sudah terdaftar pada unit lain.',
  serial_demo_locked: 'Nomor seri data demo tidak dapat diubah.',
  unit_not_found: 'Unit tidak ditemukan.',
  unit_unavailable: 'Unit tidak tersedia (mungkin sudah terjual, dipesan, atau sedang dipindahkan).',
  insufficient_stock: 'Stok tidak mencukupi.',
  negative_stock: 'Penyesuaian akan membuat stok negatif.',
  invalid_qty: 'Jumlah tidak valid.',
  invalid_item: 'Item tidak valid (periksa harga, jumlah, atau diskon).',
  discount_over_limit: 'Diskon melebihi batas yang diizinkan untuk peran Anda.',
  empty_cart: 'Keranjang kosong.',
  serialized_qty_must_be_1: 'Barang berseri harus berjumlah 1 per baris.',
  invalid_payment_method: 'Metode pembayaran tidak dikenal.',
  payment_method_required: 'Pilih metode pembayaran.',
  reason_required: 'Alasan wajib diisi (minimal 3 karakter).',
  status_via_workflow: 'Status ini hanya dapat diubah lewat penjualan atau transfer.',
  sale_not_found: 'Transaksi tidak ditemukan.',
  sale_not_voidable: 'Transaksi ini tidak dapat dibatalkan (sudah dibatalkan atau memiliki retur).',
  item_not_found: 'Item transaksi tidak ditemukan.',
  item_not_returnable: 'Item ini tidak dapat diretur.',
  invalid_return_qty: 'Jumlah retur melebihi jumlah yang dibeli.',
  refund_exceeds: 'Nilai pengembalian melebihi nilai item.',
  invalid_branches: 'Cabang asal/tujuan tidak valid.',
  cross_origin_transfer: 'Tidak dapat memindahkan stok antara cabang demo dan cabang nyata.',
  transfer_not_found: 'Transfer tidak ditemukan.',
  transfer_not_pending: 'Transfer sudah diproses.',
  invalid_ticket: 'Data tiket belum lengkap.',
  ticket_not_found: 'Tiket tidak ditemukan.',
  invalid_reason: 'Alasan pengeluaran tidak valid.',
  opname_not_found: 'Stok opname tidak ditemukan.',
  opname_not_draft: 'Stok opname ini sudah selesai atau dibatalkan.',
  opname_in_progress: 'Masih ada stok opname yang berjalan. Selesaikan atau batalkan dulu.',
  payment_insufficient: 'Uang diterima kurang dari total tagihan.',
  invalid_discount: 'Diskon transaksi tidak valid.',
  resolution_required: 'Isi hasil penyelesaian sebelum menutup tiket.',
  invalid_percent: 'Persentase diskon/pajak harus antara 0 dan 100 (maksimal 2 angka desimal).',
  tax_not_allowed: 'Tarif pajak harus sesuai pengaturan toko. Hanya Admin yang dapat mengubahnya.',
  payment_not_verified: 'Pembayaran non-tunai harus diverifikasi terlebih dahulu sebelum dikonfirmasi.',
  bank_not_configured: 'Rekening tujuan transfer belum diatur. Minta Super Admin mengisinya di Pengaturan.',
  reference_required: 'Isi nomor referensi atau keterangan bukti transfer.',
  approval_required: 'Isi kode persetujuan/nomor referensi dari mesin EDC (minimal 4 karakter).',
  not_assigned: 'Tiket ini tidak ditugaskan kepada Anda.',
  invalid_transition: 'Perubahan status ini tidak diizinkan pada tahap tiket saat ini.',
  wrong_status: 'Tindakan ini tidak dapat dilakukan pada status tiket saat ini.',
  wrong_type: 'Tindakan ini tidak berlaku untuk jenis layanan tiket ini.',
  invalid_type: 'Jenis layanan tidak valid.',
  estimate_not_found: 'Estimasi tidak ditemukan.',
  estimate_not_ready: 'Estimasi ini tidak berstatus menunggu dikirim.',
  estimate_not_decidable: 'Estimasi ini sudah diputuskan atau belum dikirim kepada pelanggan.',
  estimate_already_decided: 'Estimasi awal sudah diputuskan pelanggan.',
  items_required: 'Isi minimal satu baris rincian.',
  invalid_items: 'Rincian tidak valid (periksa nama, jumlah, dan harga).',
  invalid_diagnosis: 'Hasil pemeriksaan dan nama kerusakan wajib diisi (minimal 3 karakter).',
  diagnosis_required: 'Isi diagnosis teknisi terlebih dahulu sebelum membuat estimasi.',
  warranty_undecided: 'Keputusan ditanggung garansi harus ditetapkan Customer Service lebih dulu.',
  warranty_already_decided: 'Keputusan garansi sudah ditetapkan.',
  invalid_decision: 'Keputusan tidak valid.',
  work_locked: 'Pekerjaan dikunci: masih ada estimasi yang menunggu persetujuan pelanggan.',
  no_approved_estimate: 'Belum ada persetujuan biaya dari pelanggan atau keputusan garansi ditanggung.',
  repair_log_required: 'Catat minimal satu tindakan perbaikan sebelum pengujian akhir.',
  invalid_time: 'Waktu selesai tidak boleh lebih awal dari waktu mulai.',
  invalid_note: 'Catatan wajib diisi (minimal 3 karakter).',
  billing_required: 'Tiket ini memiliki biaya yang harus ditagihkan lewat kasir.',
  nothing_to_bill: 'Tidak ada biaya yang disetujui untuk ditagihkan.',
  invoice_exists: 'Invoice untuk tiket ini sudah ada.',
  invoice_not_found: 'Invoice tidak ditemukan.',
  invoice_not_payable: 'Invoice ini sudah lunas atau dibatalkan.',
  invoice_has_payments: 'Invoice masih memiliki pembayaran aktif. Reversal pembayaran dulu.',
  invoice_mismatch: 'Nominal invoice tidak cocok dengan rincian yang disetujui.',
  overpayment: 'Nominal melebihi sisa tagihan.',
  invalid_amount: 'Nominal pembayaran tidak valid.',
  payment_not_found: 'Pembayaran tidak ditemukan atau sudah direversal.',
  unpaid_invoice: 'Tagihan belum lunas. Laptop belum dapat diserahkan tanpa otorisasi admin.',
  receiver_required: 'Isi nama penerima laptop.',
  receipt_required: 'Isi kondisi fisik laptop saat diterima.',
  receipt_exists: 'Penerimaan unit sudah tercatat.',
  invalid_device: 'Isi merek dan model laptop.',
  customer_required: 'Pilih atau isi data pelanggan.',
  unit_required: 'Klaim garansi harus memilih unit yang dibeli di toko.',
  claim_already_open: 'Unit ini masih memiliki klaim garansi yang berjalan.',
  unit_not_received: 'Laptop belum dicatat diterima di toko.',
  invalid_photo: 'Foto tidak valid.',
  too_many_photos: 'Maksimal 6 foto.',
  use_new_workflow: 'Fitur ini sudah diganti alur baru. Muat ulang halaman.',
  invalid_kind: 'Jenis catatan tidak valid.',
  invalid_technician_assignment: 'Teknisi yang dipilih tidak valid atau tidak aktif.',
  claim_not_found: 'Klaim tidak ditemukan.',
  estimate_invalid_validation: 'Estimasi ini dinilai teknisi tidak sesuai. Tunggu estimasi revisi.',
  insufficient_tendered: 'Uang yang diterima kurang dari nominal pembayaran.',
  payment_not_confirmed: 'Centang konfirmasi bahwa dana non-tunai sudah benar-benar diterima.',
  validation_required: 'Estimasi dari CS belum divalidasi teknisi.',
  invoice_issued: 'Invoice sudah diterbitkan dan rinciannya tidak dapat diubah lagi.',
  invoice_not_issued: 'Invoice masih draf. Terbitkan invoice terlebih dahulu sebelum menerima pembayaran.',
  duplicate_payment: 'Pembayaran yang sama baru saja dicatat. Periksa Riwayat pembayaran sebelum mencatat lagi.',
  invalid_tax_config: 'Pengaturan PPN tidak valid (tarif/DPP). Minta Super Admin memeriksanya di Pengaturan.',
  // --- Pengadaan, penerimaan, barang keluar, opname, spare part (INV-1..3) ---
  self_approval_forbidden: 'Anda tidak dapat menyetujui data yang Anda input sendiri. Minta pengguna berwenang lain memverifikasi.',
  role_deprecated: 'Peran ini sudah dihapus dari sistem. Pilih salah satu dari enam peran yang tersedia.',
  order_not_found: 'Pengadaan tidak ditemukan.',
  invalid_status: 'Tindakan ini tidak dapat dilakukan pada status saat ini. Muat ulang halaman.',
  supplier_not_found: 'Supplier tidak ditemukan atau tidak aktif.',
  supplier_duplicate: 'Nama supplier sudah terdaftar.',
  invalid_supplier: 'Nama supplier wajib diisi (minimal 2 karakter).',
  doc_ref_required: 'Nomor dokumen pesanan (PO) wajib diisi.',
  cost_required: 'Harga modal wajib diisi untuk semua barang yang dipesan.',
  info_required: 'Isi informasi pengiriman dari supplier (minimal 3 karakter).',
  receipt_not_found: 'Penerimaan barang tidak ditemukan.',
  receipt_in_progress: 'Masih ada penerimaan barang yang belum selesai diverifikasi untuk pesanan ini.',
  empty_receipt: 'Isi minimal satu baris hasil pemeriksaan barang.',
  serial_required: 'Nomor seri wajib diisi untuk setiap laptop yang diterima.',
  inspection_failed: 'Barang yang gagal pemeriksaan (spesifikasi/kelengkapan/kondisi) harus dicatat sebagai ketidaksesuaian, bukan diterima.',
  discrepancy_required: 'Pilih jenis ketidaksesuaian untuk barang yang ditolak.',
  over_receive: 'Jumlah diterima + ditolak melebihi sisa pesanan.',
  request_not_found: 'Pengajuan tidak ditemukan.',
  request_pending: 'Unit ini sudah memiliki pengajuan barang keluar yang menunggu keputusan.',
  investigation_required: 'Hasil pemeriksaan kehilangan wajib diisi (minimal 10 karakter).',
  opname_not_submitted: 'Stok opname belum dikirim untuk diverifikasi.',
  part_not_found: 'Data spare part tidak ditemukan.',
  part_requires_quantity_product: 'Produk spare part harus berjenis kuantitas (bukan unit berseri).',
  price_not_set: 'Harga jual produk belum diisi di data Produk. Isi harga terlebih dahulu.',
};

/** Kode Postgres/PostgREST yang berarti struktur database tidak sesuai dengan kode aplikasi (migration belum/keliru diterapkan). */
const SCHEMA_DRIFT = new Set(['PGRST202', 'PGRST203', 'PGRST204', 'PGRST205', '42883', '42703', '42P01', '42804']);

/** Pesan aman untuk pengguna. Detail teknis TIDAK ditampilkan (hanya di log server); hanya kode singkat non-sensitif untuk pelacakan. */
export function friendly(e: unknown): string {
  if (e instanceof AppError) return e.message;
  const x = e as { message?: string; code?: string };
  const msg = x?.message ?? '';
  for (const key of Object.keys(RPC_MESSAGES)) if (msg.includes(key)) return RPC_MESSAGES[key];
  if (x?.code === '23505') return 'Data duplikat: nilai unik sudah dipakai.';
  if (x?.code === '23514') return 'Data melanggar aturan validasi database.';
  if (x?.code === '23503') return 'Data terkait tidak ditemukan (relasi tidak valid). Muat ulang halaman lalu coba lagi.';
  if (x?.code === '23502') return 'Ada data wajib yang kosong. Periksa isian lalu coba lagi.';
  if (x?.code === '42501') return 'Tindakan ditolak oleh aturan akses data.';
  if (x?.code && SCHEMA_DRIFT.has(x.code)) return `Struktur database belum sesuai dengan versi aplikasi (kode ${x.code}). Minta admin menjalankan migration SERVIS-1 sampai SERVIS-5 di Supabase (lihat database/servis/PETUNJUK-SERVIS.md).`;
  return `Terjadi kesalahan pada server. Coba lagi; jika berulang, hubungi admin${x?.code ? ` (kode ${String(x.code).slice(0, 12)})` : ''}.`;
}

export function isRedirect(e: unknown): boolean {
  return typeof e === 'object' && e !== null && 'digest' in e && String((e as { digest: unknown }).digest).startsWith('NEXT_REDIRECT');
}

export function isTransient(e: unknown): boolean {
  const m = String((e as { message?: string })?.message ?? '');
  return /fetch failed|timeout|timed out|aborted|ECONN|ENOTFOUND|network|50[234]|temporarily/i.test(m);
}

/** Log server yang aman: tanpa kunci/nilai env. */
export function logServer(label: string, e: unknown) {
  const x = e as { code?: string; message?: string };
  console.error(`[adrian] ${label}`, { code: x?.code, message: String(x?.message ?? e).slice(0, 300) });
}
