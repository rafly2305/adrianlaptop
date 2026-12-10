'use client';
import { useEffect, useState } from 'react';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { recordPaymentAction } from '@/app/(app)/cashier/actions';
import { rupiah } from '@/lib/format';

/** Form pembayaran servis oleh CS. Kembalian dihitung untuk tunai; non-tunai wajib dikonfirmasi manual. `request` mencegah pembayaran ganda. */
export function PaymentForm({ invoiceId, ticketId, remaining, methods }: { invoiceId: string; ticketId: string; remaining: number; methods: string[] }) {
  const [request, setRequest] = useState('');
  const [method, setMethod] = useState(methods[0] ?? 'Tunai');
  const [amount, setAmount] = useState(String(remaining));
  const [tendered, setTendered] = useState(String(remaining));
  useEffect(() => { setRequest(crypto.randomUUID()); }, []);
  const cash = /^(tunai|cash)$/i.test(method);
  const change = cash ? Math.max(0, (Number(tendered) || 0) - (Number(amount) || 0)) : 0;
  const short = cash && (Number(tendered) || 0) < (Number(amount) || 0);
  return (
    <ActionForm action={recordPaymentAction} className="space-y-3">
      <input type="hidden" name="invoice" value={invoiceId} /><input type="hidden" name="ticket" value={ticketId} /><input type="hidden" name="request" value={request} />
      <label className="block"><span className="label">Metode pembayaran</span>
        <select className="input" name="method" value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((m) => <option key={m}>{m}</option>)}</select></label>
      <label className="block"><span className="label">Nominal dibayarkan (Rp)</span><span className="block text-xs text-ink-500">Sisa tagihan {rupiah(remaining)}</span>
        <input className="input" type="number" name="amount" min="1" max={remaining} step="1" value={amount} onChange={(e) => { setAmount(e.target.value); if (cash) setTendered(e.target.value); }} required /></label>
      {cash ? <>
        <label className="block"><span className="label">Uang diterima (Rp)</span><input className="input" type="number" name="tendered" min="1" step="1" value={tendered} onChange={(e) => setTendered(e.target.value)} required /></label>
        <p className={`text-sm font-semibold ${short ? 'text-bad' : ''}`}>{short ? 'Uang diterima kurang dari nominal.' : `Kembalian: ${rupiah(change)}`}</p>
      </> : <>
        <label className="block"><span className="label">Nomor referensi</span><span className="block text-xs text-ink-500">No. transaksi QRIS / transfer, atau 4 digit akhir kartu.</span><input className="input" name="reference" maxLength={120} required minLength={3} /></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirmed" value="yes" required className="mt-1" /> Saya sudah memeriksa bahwa dana {method} benar-benar masuk (konfirmasi manual).</label>
      </>}
      <SubmitButton confirm={`Catat pembayaran ${rupiah(Number(amount) || 0)} via ${method}?`}>{request ? 'Konfirmasi pembayaran' : 'Menyiapkan…'}</SubmitButton>
    </ActionForm>
  );
}
