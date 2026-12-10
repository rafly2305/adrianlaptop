'use client';
import { useState } from 'react';
import { rupiah } from '@/lib/format';

export type RowCol = { key: string; label: string; type?: 'text' | 'number' | 'select'; options?: { value: string; label: string }[]; placeholder?: string; step?: string; min?: string; grow?: boolean };
type Row = Record<string, string>;

/** Baris dinamis (tambah/hapus). Nilai dikirim sebagai JSON pada input tersembunyi `name`. */
export function RowsEditor({ name, columns, initial, addLabel = 'Tambah baris', showTotal = false }: {
  name: string; columns: RowCol[]; initial?: Row[]; addLabel?: string; showTotal?: boolean;
}) {
  const blank = (): Row => Object.fromEntries(columns.map((c) => [c.key, c.type === 'select' ? c.options?.[0]?.value ?? '' : '']));
  const [rows, setRows] = useState<Row[]>(initial?.length ? initial : [blank()]);
  const set = (i: number, k: string, v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const total = rows.reduce((n, r) => n + (Number(r.qty) || 0) * (Number(r.unit_price) || 0), 0);
  return (
    <div className="space-y-2">
      <input type="hidden" name={name} value={JSON.stringify(rows)} />
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2 rounded-md border border-ink-300/60 bg-canvas p-2">
          {columns.map((c) => (
            <label key={c.key} className={`block ${c.grow ? 'min-w-[12rem] flex-1' : 'w-28'}`}>
              <span className="label">{c.label}</span>
              {c.type === 'select'
                ? <select className="input" value={r[c.key]} onChange={(e) => set(i, c.key, e.target.value)}>{c.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                : <input className="input" type={c.type === 'number' ? 'number' : 'text'} step={c.step} min={c.min} placeholder={c.placeholder} value={r[c.key]} onChange={(e) => set(i, c.key, e.target.value)} />}
            </label>
          ))}
          <button type="button" className="btn-ghost" onClick={() => setRows((x) => (x.length > 1 ? x.filter((_, j) => j !== i) : x))} aria-label="Hapus baris" disabled={rows.length === 1}>Hapus</button>
        </div>
      ))}
      <div className="flex items-center justify-between">
        <button type="button" className="btn-ghost" onClick={() => setRows((r) => [...r, blank()])}>+ {addLabel}</button>
        {showTotal && <span className="text-sm font-semibold">Total: {rupiah(total)}</span>}
      </div>
    </div>
  );
}
