import Link from 'next/link';
import Image from 'next/image';
import AuthErrorMessage from './AuthErrorMessage';

export const metadata = { title: 'Verifikasi Email' };

export default function AuthErrorPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-5">
      <section className="w-full max-w-md rounded-xl border border-ink-300/60 bg-white p-6 shadow-sm sm:p-8">
        <Image src="/logo1.png" alt="Adrian Laptop Store" width={2172} height={724} className="mb-6 h-10 w-auto" />
        <AuthErrorMessage />
        <div className="flex flex-wrap gap-3">
          <Link className="btn-primary" href="/customer/login">Masuk sebagai customer</Link>
          <Link className="btn-ghost" href="/register">Daftar akun</Link>
        </div>
      </section>
    </main>
  );
}
