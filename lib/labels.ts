export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'mute' | 'demo';

export const UNIT_STATUS: Record<string, [string, Tone]> = {
  available: ['Tersedia', 'ok'], reserved: ['Dipesan', 'info'], sold: ['Terjual', 'mute'], damaged: ['Rusak', 'bad'],
  returned: ['Retur', 'warn'], in_warranty: ['Proses Garansi', 'warn'], in_transit: ['Dalam Perjalanan', 'info'], archived: ['Diarsipkan', 'mute'],
};
export const CONDITION: Record<string, string> = {
  baru: 'Baru', bekas_baik: 'Bekas - Baik', bekas_cukup: 'Bekas - Cukup', perlu_perbaikan: 'Perlu Perbaikan', belum_diperiksa: 'Belum Diperiksa',
};
export const SERIAL_STATUS: Record<string, [string, Tone]> = {
  belum_ada: ['Serial belum ada', 'warn'], belum_diverifikasi: ['Belum diverifikasi', 'warn'],
  terverifikasi: ['Terverifikasi', 'ok'], sintetis_demo: ['Sintetis (demo)', 'demo'],
};
export const SALE_STATUS: Record<string, [string, Tone]> = {
  completed: ['Selesai', 'ok'], partially_returned: ['Retur Sebagian', 'warn'], returned: ['Diretur', 'warn'], void: ['Dibatalkan', 'bad'],
};
export const PAY_STATUS: Record<string, [string, Tone]> = { paid: ['Lunas', 'ok'], partial: ['Sebagian', 'warn'], unpaid: ['Belum Bayar', 'bad'] };
export const TICKET_STATUS: Record<string, [string, Tone]> = {
  baru: ['Baru', 'info'], menunggu_verifikasi_cs: ['Menunggu Verifikasi CS', 'warn'],
  menunggu_kelengkapan_data: ['Menunggu Kelengkapan Data', 'warn'], menunggu_unit_diserahkan: ['Menunggu Unit Diserahkan', 'warn'],
  pemeriksaan_awal: ['Pemeriksaan Awal', 'info'], menunggu_teknisi: ['Menunggu Teknisi', 'warn'],
  diproses: ['Diproses', 'warn'], pemeriksaan_lanjutan: ['Pemeriksaan Lanjutan', 'info'],
  menunggu_persetujuan_customer: ['Menunggu Persetujuan Customer', 'warn'], menunggu_spare_part: ['Menunggu Spare Part', 'warn'],
  menunggu_pelanggan: ['Menunggu Pelanggan', 'warn'], sedang_diperbaiki: ['Sedang Diperbaiki', 'warn'],
  pengujian_hasil: ['Pengujian Hasil Perbaikan', 'info'], siap_diambil: ['Siap Diambil', 'ok'],
  menunggu_keputusan_garansi: ['Menunggu Keputusan Garansi', 'warn'], menunggu_pembayaran: ['Menunggu Pembayaran', 'warn'],
  menunggu_pengambilan: ['Menunggu Pengambilan', 'ok'], estimasi_ditolak: ['Estimasi Ditolak', 'bad'],
  selesai: ['Selesai', 'ok'], ditolak: ['Ditolak', 'bad'], dibatalkan: ['Dibatalkan', 'mute'],
};
export const TICKET_TYPE: Record<string, string> = { keluhan: 'Keluhan (portal)', klaim_garansi: 'Klaim Garansi', servis_berbayar: 'Servis Berbayar' };
export const WARRANTY_DECISION: Record<string, [string, Tone]> = {
  menunggu_verifikasi: ['Menunggu Verifikasi', 'warn'], ditanggung: ['Ditanggung Garansi', 'ok'], tidak_ditanggung: ['Tidak Ditanggung', 'bad'],
};
export const EST_STATUS: Record<string, [string, Tone]> = {
  siap_dikirim: ['Menunggu Dikirim CS', 'warn'], terkirim: ['Menunggu Persetujuan', 'info'], disetujui: ['Disetujui', 'ok'], ditolak: ['Ditolak', 'bad'], digantikan: ['Digantikan Revisi', 'mute'],
};
export const EST_VALIDATION: Record<string, [string, Tone]> = {
  tidak_perlu: ['Estimasi Teknisi', 'mute'], menunggu_validasi: ['Menunggu Validasi Teknisi', 'warn'], sesuai: ['Tervalidasi Teknisi', 'ok'],
  tidak_sesuai: ['Tidak Sesuai (perlu revisi)', 'bad'], direvisi: ['Sudah Direvisi', 'mute'],
};
export const INVOICE_STATUS: Record<string, [string, Tone]> = {
  belum_dibayar: ['Belum Dibayar', 'bad'], menunggu_pembayaran: ['Menunggu Pembayaran', 'warn'], sebagian: ['Sebagian Dibayar', 'warn'], dibayar: ['Lunas', 'ok'], dibatalkan: ['Dibatalkan', 'mute'],
};
export const QC_RESULT: Record<string, [string, Tone]> = { lulus: ['Lulus', 'ok'], tidak_lulus: ['Tidak Lulus', 'bad'], tidak_diuji: ['Tidak Diuji', 'mute'] };
export const QC_ITEMS: { key: string; label: string }[] = [
  { key: 'power_on', label: 'Laptop berhasil menyala' }, { key: 'keyboard', label: 'Keyboard berfungsi' }, { key: 'touchpad', label: 'Touchpad berfungsi' },
  { key: 'display', label: 'Layar normal' }, { key: 'wifi', label: 'Wi-Fi berfungsi' }, { key: 'usb', label: 'Port USB berfungsi' },
  { key: 'charging', label: 'Pengisian daya normal' }, { key: 'battery', label: 'Baterai berfungsi' }, { key: 'main_complaint', label: 'Keluhan utama sudah teratasi' },
];
/** Status yang masih berjalan (belum selesai/dibatalkan). */
export const OPEN_TICKET_STATUSES = ['baru','menunggu_verifikasi_cs','menunggu_kelengkapan_data','menunggu_unit_diserahkan','pemeriksaan_awal','menunggu_teknisi','diproses','pemeriksaan_lanjutan','menunggu_keputusan_garansi','menunggu_persetujuan_customer','menunggu_spare_part','menunggu_pelanggan','sedang_diperbaiki','pengujian_hasil','siap_diambil','menunggu_pembayaran','menunggu_pengambilan','estimasi_ditolak'];
export const DEVICE_ORIGIN: Record<string, string> = { adrian: 'Adrian Laptop Store', toko_lain: 'Toko lain', pribadi: 'Laptop pribadi' };
export const WARRANTY_STATE: Record<string, [string, Tone]> = {
  aktif: ['Garansi Aktif', 'ok'], berakhir: ['Garansi Kedaluwarsa', 'bad'], belum_diverifikasi: ['Garansi Menunggu Verifikasi', 'warn'], tidak_ada: ['Tidak Terkait Garansi', 'mute'],
};
export const TRANSFER_STATUS: Record<string, [string, Tone]> = { pending: ['Menunggu', 'warn'], in_transit: ['Dalam Pengiriman', 'info'], received: ['Diterima', 'ok'], cancelled: ['Dibatalkan', 'bad'] };
export const MOVEMENT: Record<string, string> = {
  receive: 'Penerimaan', issue: 'Pengeluaran', sale: 'Penjualan', sale_void: 'Batal Jual', return: 'Retur', adjust: 'Penyesuaian',
  transfer_out: 'Transfer Keluar', transfer_in: 'Transfer Masuk', transfer_cancel: 'Transfer Dibatalkan',
};
export const TICKET_CATEGORIES = ['Tidak menyala', 'Layar bermasalah', 'Baterai / charger', 'Keyboard / touchpad', 'Performa lambat', 'Software / OS', 'Kerusakan fisik', 'Lainnya'];

export const ISSUE_REASONS: Record<string, string> = { rusak: 'Barang rusak', internal: 'Kebutuhan internal', hilang: 'Barang hilang', lainnya: 'Pengeluaran lainnya' };
/** Alasan yang boleh diajukan lewat alur persetujuan (penjualan = POS, servis = konfirmasi spare part, transfer = alur transfer). */
export const STOCKOUT_REASONS: Record<string, string> = { rusak: 'Barang rusak', hilang: 'Barang hilang', internal: 'Kebutuhan internal' };
export const STOCKOUT_STATUS: Record<string, [string, Tone]> = { submitted: ['Menunggu PIC', 'warn'], approved: ['Disetujui', 'ok'], rejected: ['Ditolak', 'bad'], cancelled: ['Dibatalkan', 'mute'] };
export const PROC_STATUS: Record<string, [string, Tone]> = {
  need_reported: ['Kebutuhan dilaporkan', 'mute'], submitted: ['Menunggu persetujuan', 'warn'], approved: ['Disetujui', 'info'], rejected: ['Ditolak', 'bad'],
  ordered: ['Dipesan ke supplier', 'info'], shipped: ['Dikirim supplier', 'info'], arrived: ['Barang tiba', 'warn'],
  partially_received: ['Diterima sebagian', 'warn'], completed: ['Selesai', 'ok'], closed_short: ['Ditutup (kurang)', 'mute'], cancelled: ['Dibatalkan', 'bad'],
};
export const RECEIPT_STATUS: Record<string, [string, Tone]> = { draft: ['Diperiksa Sales', 'mute'], submitted: ['Menunggu verifikasi PIC', 'warn'], verified: ['Terverifikasi', 'ok'] };
export const DISCREPANCY: Record<string, string> = { rusak: 'Rusak', tidak_sesuai: 'Tidak sesuai pesanan', spesifikasi_beda: 'Spesifikasi berbeda', tidak_lengkap: 'Tidak lengkap', lainnya: 'Lainnya' };
export const PART_STOCK_STATUS: Record<string, [string, Tone]> = { none: ['Tanpa stok', 'mute'], pending: ['Menunggu konfirmasi', 'warn'], confirmed: ['Stok dikurangi', 'ok'], cancelled: ['Dibatalkan', 'bad'] };
export const OPNAME_STATUS: Record<string, [string, Tone]> = { draft: ['Dihitung Sales', 'warn'], submitted: ['Menunggu verifikasi PIC', 'info'], confirmed: ['Selesai', 'ok'], cancelled: ['Dibatalkan', 'bad'] };
