import Link from 'next/link';
import Image from 'next/image';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { registerCustomerAction } from './actions';

export const metadata = { title: 'Daftar Akun Customer' };

export default function RegisterCustomerPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-5">
      <section className="w-full max-w-lg rounded-xl border border-ink-300/60 bg-white p-6 shadow-sm sm:p-8">
        <Image src="/logo1.png" alt="Adrian Laptop Store" width={2172} height={724} className="mb-6 h-10 w-auto" />
        <h1 className="text-2xl font-semibold">Buat akun customer</h1>
        <p className="mb-6 mt-1 text-sm text-ink-500">Daftar untuk melihat garansi laptop, mengajukan klaim, dan memantau perkembangan layanan.</p>
        <ActionForm action={registerCustomerAction} className="space-y-4">
          <label className="block"><span className="label">Nama lengkap</span><input className="input" name="full_name" autoComplete="name" required minLength={3} maxLength={120} /></label>
          <label className="block"><span className="label">Nomor telepon</span><input className="input" name="phone" type="tel" autoComplete="tel" required minLength={8} maxLength={30} /></label>
          <label className="block"><span className="label">Email</span><input className="input" name="email" type="email" autoComplete="email" required /></label>
          <label className="block"><span className="label">Password</span><input className="input" name="password" type="password" autoComplete="new-password" required minLength={8} /></label>
          <label className="block"><span className="label">Konfirmasi password</span><input className="input" name="confirm_password" type="password" autoComplete="new-password" required /></label>
          <SubmitButton className="btn-primary w-full">Daftar akun</SubmitButton>
        </ActionForm>
        <p className="mt-5 text-center text-sm text-ink-500">Sudah punya akun? <Link className="font-medium text-brand underline" href="/customer/login">Masuk di sini</Link></p>
        <p className="mt-3 text-center text-xs text-ink-500"><Link href="/" className="underline">← Kembali ke beranda</Link></p>
      </section>
    </main>
  );
}
