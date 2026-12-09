import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { getRequestOrigin, safeNextPath } from '@/lib/site-url';
import { logServer } from '@/lib/errors';

/**
 * Callback tautan email Supabase (verifikasi pendaftaran customer).
 * Mendukung dua bentuk tautan:
 *  - ?code=...                      (alur PKCE bawaan @supabase/ssr)
 *  - ?token_hash=...&type=signup    (template email kustom; tidak bergantung pada browser pendaftaran)
 * Sesi dianggap berhasil HANYA bila pertukaran/verifikasi sukses dan getUser() mengembalikan user.
 * Kegagalan selalu diarahkan ke /auth/error (halaman publik) agar tidak ada redirect loop.
 */
export const dynamic = 'force-dynamic';

const OTP_TYPES: EmailOtpType[] = ['signup', 'email', 'magiclink', 'invite', 'recovery', 'email_change'];

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const origin = (await getRequestOrigin()) ?? new URL(request.url).origin;
  const fail = (reason: string) => NextResponse.redirect(new URL(`/auth/error?reason=${reason}`, origin));

  // Supabase kadang menaruh error di query string.
  const queryError = searchParams.get('error_code') ?? searchParams.get('error');
  if (queryError) return fail(queryError === 'otp_expired' ? 'expired' : 'invalid');

  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type') as EmailOtpType | null;
  const next = safeNextPath(searchParams.get('next'));

  const sb = await createClient();

  if (code) {
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (error) {
      logServer('auth.callback.exchange', error);
      if (/code verifier/i.test(error.message)) return fail('pkce');
      if (error.code === 'otp_expired' || /expired/i.test(error.message)) return fail('expired');
      return fail('invalid');
    }
  } else if (tokenHash && type && OTP_TYPES.includes(type)) {
    const { error } = await sb.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error) {
      logServer('auth.callback.verifyOtp', error);
      return fail(error.code === 'otp_expired' || /expired/i.test(error.message) ? 'expired' : 'invalid');
    }
  } else {
    // Tanpa code/token: kemungkinan error ada di fragment (#error=...) yang hanya terbaca browser.
    // Fragment ikut terbawa oleh redirect, sehingga halaman /auth/error dapat menampilkannya.
    return fail('missing');
  }

  const { data, error: userError } = await sb.auth.getUser();
  if (userError || !data.user) return fail('session');

  const { data: account, error: accountError } = await sb.from('customer_accounts').select('user_id').eq('user_id', data.user.id).maybeSingle();
  if (accountError || !account) return fail('noaccount');

  return NextResponse.redirect(new URL(next, origin));
}
