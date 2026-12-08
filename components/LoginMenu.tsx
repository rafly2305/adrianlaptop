'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

/** Tombol Login di header publik: memilih login Customer (/customer/login) atau Karyawan (/login). */
export function LoginMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="login-menu" ref={ref}>
      <button type="button" className="login-trigger" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Login <span aria-hidden="true" className={open ? 'chev open' : 'chev'}>▾</span>
      </button>
      {open && (
        <div className="login-panel" role="menu">
          <Link role="menuitem" href="/customer/login" onClick={() => setOpen(false)}>
            <b>Login Customer</b>
            <small>Portal pelanggan: pengaduan &amp; garansi</small>
          </Link>
          <Link role="menuitem" href="/login" onClick={() => setOpen(false)}>
            <b>Login Karyawan</b>
            <small>Dashboard internal toko</small>
          </Link>
        </div>
      )}
    </div>
  );
}
