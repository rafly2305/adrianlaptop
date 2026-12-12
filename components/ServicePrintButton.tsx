'use client';
import { useState } from 'react';
import { logPrintAction } from '@/app/(app)/service/flow-actions';

/** Mencatat cetak (agar cetak ulang terlacak) lalu membuka dialog cetak. Tidak membuat transaksi baru. */
export function ServicePrintButton({ ticket, doc, payment, width, reprint }: { ticket: string; doc: 'nota_servis' | 'struk_pembayaran' | 'invoice_servis'; payment: string | null; width: 58 | 80; reprint: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn-primary no-print" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await logPrintAction(ticket, doc, payment, width); } catch { /* pencatatan gagal tidak boleh menghalangi cetak */ }
      setBusy(false);
      window.print();
    }}>{busy ? 'Menyiapkan…' : reprint ? 'Cetak ulang' : 'Cetak'}</button>
  );
}
