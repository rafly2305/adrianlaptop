import Link from 'next/link';
import { requirePage } from '@/lib/context';
import { run } from '@/lib/db';
import { TICKET_STATUS, TICKET_TYPE } from '@/lib/labels';
import { fdate } from '@/lib/format';
import { Chip, Empty, PageHeader, Stat, StatusBadge, TableWrap, one } from '@/components/ui';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const GROUPS: { key: string; label: string; statuses: string[] }[] = [
  { key: 'antre', label: 'Menunggu pemeriksaan', statuses: ['menunggu_teknisi', 'pemeriksaan_awal'] },
  { key: 'perbaikan', label: 'Sedang diperbaiki', statuses: ['sedang_diperbaiki'] },
  { key: 'part', label: 'Menunggu spare part', statuses: ['menunggu_spare_part'] },
  { key: 'qc', label: 'Menunggu QC', statuses: ['pengujian_hasil'] },
  { key: 'tunggu', label: 'Menunggu pihak lain', statuses: ['menunggu_keputusan_garansi', 'menunggu_persetujuan_customer'] },
  { key: 'selesai', label: 'Pekerjaan selesai', statuses: ['siap_diambil', 'menunggu_pembayaran', 'menunggu_pengambilan', 'estimasi_ditolak', 'selesai'] },
];

export default async function TechnicianDashboard({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePage('technician.view');
  const sp = await searchParams;
  const filter = one(sp.g) ?? '';
  // RLS membatasi teknisi hanya pada tiketnya (atau antrean yang belum diambil); admin melihat semua.
  const rows = await run<Row[]>('pekerjaan teknisi', () => ctx.sb.from('service_tickets')
    .select('id,ticket_no,status,ticket_type,category,received_at,device_brand,device_model,assigned_to,customers(name),assignee:profiles!assigned_to(full_name)')
    .in('branch_id', ctx.branchIds).in('status', GROUPS.flatMap((g) => g.statuses)).order('received_at', { ascending: true }).limit(500));
  const count = (g: { statuses: string[] }) => rows.filter((r) => g.statuses.includes(r.status)).length;
  const sel = GROUPS.find((g) => g.key === filter);
  const list = (sel ? rows.filter((r) => sel.statuses.includes(r.status)) : rows.filter((r) => !GROUPS[5].statuses.includes(r.status)));
  const unclaimed = rows.filter((r) => !r.assigned_to && r.status === 'menunggu_teknisi').length;
  return (
    <>
      <PageHeader title="Dashboard teknisi" sub="Pekerjaan yang ditugaskan kepada Anda. Diagnosis awal gratis; perbaikan berbayar baru dimulai setelah pelanggan menyetujui estimasi." />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <Link href="/technician" className="block"><Stat label="Total pekerjaan" value={rows.filter((r) => !GROUPS[5].statuses.includes(r.status)).length} hint={unclaimed ? `${unclaimed} belum diambil` : undefined} /></Link>
        {GROUPS.map((g) => <Link key={g.key} href={`/technician?g=${g.key}`} className="block"><Stat label={g.label} value={count(g)} /></Link>)}
      </div>
      {list.length === 0 ? <Empty title="Tidak ada pekerjaan" hint="Pekerjaan baru muncul setelah Customer Service menerima laptop." /> : (
        <TableWrap><table className="tbl"><thead><tr><th>Tiket</th><th>Masuk</th><th>Pelanggan</th><th>Laptop</th><th>Jenis</th><th>Keluhan</th><th>Status</th><th>Teknisi</th></tr></thead><tbody>
          {list.map((t) => <tr key={t.id}>
            <td><Link className="text-brand underline" href={`/service/${t.id}`}><Chip>{t.ticket_no}</Chip></Link></td>
            <td>{fdate(t.received_at)}</td><td>{t.customers?.name ?? '-'}</td><td>{[t.device_brand, t.device_model].filter(Boolean).join(' ') || '-'}</td>
            <td>{TICKET_TYPE[t.ticket_type] ?? t.ticket_type}</td><td>{t.category}</td><td><StatusBadge map={TICKET_STATUS} value={t.status} /></td><td>{t.assignee?.full_name ?? 'Belum diambil'}</td></tr>)}
        </tbody></table></TableWrap>)}
    </>
  );
}
