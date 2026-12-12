import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { getContext } from '@/lib/context';
import { loginAction } from './actions';

export const metadata = { title: 'Login Karyawan', robots: { index: false, follow: false } };

export default async function StaffLoginPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  // Karyawan yang sudah punya sesi aktif langsung ke dashboard; akun tanpa profil aktif (mis. customer) tetap melihat form.
  const ctx = e ? null : await getContext().catch(() => null);
  if (ctx?.profile?.active) redirect('/dashboard');
  const notice = e === 'role' ? 'Peran akun ini sudah tidak digunakan. Hubungi Super Admin untuk menetapkan peran yang sesuai.' : e === 'noprofile' ? 'Akun ini tidak memiliki akses karyawan atau belum diaktifkan oleh admin.' : e === 'config' ? 'Konfigurasi server belum lengkap. Hubungi admin.' : null;
  return (
    <main className="grid min-h-screen bg-white lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-[#0b1728] text-white lg:flex lg:flex-col lg:justify-between">
        <Image src="/logo.png" alt="" fill sizes="55vw" className="object-cover" priority />
        {/* Overlay biru identitas toko (sama dengan warna situs publik) */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#174d86]/80 via-[#123f70]/85 to-[#0b1728]/95" />
        <div className="relative z-10 flex h-full flex-col justify-between p-12">
          <p className="text-sm font-semibold tracking-widest text-white/80">ADRIAN LAPTOP STORE · CIDODOL</p>
          <div>
            <p className="max-w-md text-3xl font-semibold leading-snug">Setiap unit punya nomor seri. Setiap stok punya riwayat.</p>
            <p className="mt-3 max-w-md text-white/70">Sistem informasi untuk penjualan, inventaris, layanan pelanggan, dan garansi di toko Cidodol.</p>
          </div>
          <p className="font-mono text-xs text-white/60">Sistem Informasi Manajemen Adrian Laptop Store · Cidodol</p>
        </div>
      </section>
      <section className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <Link href="/" className="mb-6 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">← Kembali ke beranda</Link>
          <Image src="/logo1.png" alt="Adrian Laptop Store" width={2172} height={724} className="mb-5 h-12 w-auto" />
          <h1 className="text-2xl font-semibold text-[#123f70]">Login Karyawan</h1>
          <p className="mb-6 mt-1 text-sm text-ink-500">Area internal Adrian Laptop Store. Masuk menggunakan akun karyawan Anda.</p>
          {notice && <div role="alert" className="mb-4 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">{notice}</div>}
          <ActionForm action={loginAction} className="space-y-4">
            <label className="block"><span className="label">Email</span><input className="input" name="email" type="email" autoComplete="username" required /></label>
            <label className="block"><span className="label">Password</span><input className="input" name="password" type="password" autoComplete="current-password" required /></label>
            <SubmitButton className="btn-primary w-full">Masuk</SubmitButton>
          </ActionForm>
          <p className="mt-6 text-xs text-ink-500">Lupa password? Hubungi Super Admin untuk mengatur ulang akun Anda.</p>
        </div>
      </section>
    </main>
  );
}
