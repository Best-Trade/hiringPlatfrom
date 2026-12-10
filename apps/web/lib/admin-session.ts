import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Tokens } from './session';

// The platform admin session: like the company staff's, under its own names so the two never share a token.

export const ADMIN_ACCESS_COOKIE = 'hp_admin_at';
export const ADMIN_REFRESH_COOKIE = 'hp_admin_rt';
const REFRESH_DAYS = 1;

const base = () => ({ httpOnly: true, sameSite: 'lax' as const, path: '/', secure: process.env.NODE_ENV === 'production' });

export async function setAdminSession(t: Tokens): Promise<void> {
  const jar = await cookies();
  jar.set(ADMIN_ACCESS_COOKIE, t.access_token, { ...base(), maxAge: Math.max(30, t.expires_in - 10) });
  jar.set(ADMIN_REFRESH_COOKIE, t.refresh_token, { ...base(), maxAge: REFRESH_DAYS * 24 * 3600 });
}

export async function clearAdminSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(ADMIN_ACCESS_COOKIE);
  jar.delete(ADMIN_REFRESH_COOKIE);
}

export async function readAdminRefreshToken(): Promise<string | undefined> {
  return (await cookies()).get(ADMIN_REFRESH_COOKIE)?.value;
}

/** The access token for an admin page. No session: to the sign-in. Only the refresh token left: to the refresh route. */
export async function requireAdminToken(next: string): Promise<string> {
  const jar = await cookies();
  const at = jar.get(ADMIN_ACCESS_COOKIE)?.value;
  if (at) return at;
  const q = `?next=${encodeURIComponent(next)}`;
  redirect(jar.get(ADMIN_REFRESH_COOKIE)?.value ? `/admin/session/refresh${q}` : `/admin/login${q}`);
}
