'use server';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

export async function customerLogoutAction() {
  const sb = await createClient();
  await sb.auth.signOut();
  redirect('/customer/login');
}
