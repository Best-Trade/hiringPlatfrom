'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
export async function signIn(formData: FormData) {
  const name = String(formData.get('name') ?? '');
  (await cookies()).set('session', name || 'x', { httpOnly: true, sameSite: 'lax', path: '/' });
  redirect('/company/inbox');
}
