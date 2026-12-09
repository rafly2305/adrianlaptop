import Link from 'next/link';
import Image from 'next/image';
import { ActionForm, SubmitButton } from '@/components/ActionForm';
import { customerLoginAction } from './actions';

export const metadata = { title: 'Login Customer' };

export default function CustomerLoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-5">
      <section className="w-full max-w-md rounded-xl border border-ink-300/60 bg-white p-6 shadow-sm sm:p-8">
        <Image src="/logo1.png" alt="Adrian Laptop Store" width={2172} height={724} className="mb-6 h-10 w-auto" />
        <h1 className="text-2xl font-semibold">Login customer</h1>
        <p className="mb-6 mt-1 text-sm text-ink-500">Masuk untuk melihat perkembangan keluhan Anda.</p>
        <ActionForm action={customerLoginAction} className="space-y-4">
          <label className="block"><span className="label">Email</span><input className="input" name="email" type="email" autoComplete="username" required /></label>
          <label className="block"><span className="label">Password</span><input className="input" name="password" type="password" autoComplete="current-password" required /></label>
          <SubmitButton className="btn-primary w-full">Masuk</SubmitButton>
        </ActionForm>
        <p className="mt-5 text-center text-sm text-ink-500">Belum punya akun? <Link className="font-medium text-brand underline" href="/register">Daftar sekarang</Link></p>
        <p className="mt-3 text-center text-xs text-ink-500"><Link href="/" className="underline">← Kembali ke beranda</Link></p>
      </section>
    </main>
  );
}
