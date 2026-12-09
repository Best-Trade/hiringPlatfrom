import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Tokens } from './session';

// The company staff session: the same idea as the candidate's (httpOnly cookies set by the web server), under other names so a
// candidate and a staff member on the same browser never share a token.

export const STAFF_ACCESS_COOKIE = 'hp_staff_at';
export const STAFF_REFRESH_COOKIE = 'hp_staff_rt';
const REFRESH_DAYS = 7;
const LOGIN = '/employer/login';
const REFRESH = '/employer/session/refresh';

const base = () => ({ httpOnly: true, sameSite: 'lax' as const, path: '/', secure: process.env.NODE_ENV === 'production' });

export async function setStaffSession(t: Tokens): Promise<void> {
  const jar = await cookies();
  jar.set(STAFF_ACCESS_COOKIE, t.access_token, { ...base(), maxAge: Math.max(30, t.expires_in - 10) });
  jar.set(STAFF_REFRESH_COOKIE, t.refresh_token, { ...base(), maxAge: REFRESH_DAYS * 24 * 3600 });
}

export async function clearStaffSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(STAFF_ACCESS_COOKIE);
  jar.delete(STAFF_REFRESH_COOKIE);
}

export async function readStaffRefreshToken(): Promise<string | undefined> {
  return (await cookies()).get(STAFF_REFRESH_COOKIE)?.value;
}

export async function staffAccessTokenOrNull(): Promise<string | undefined> {
  return (await cookies()).get(STAFF_ACCESS_COOKIE)?.value;
}

/** The access token for a company page. No session: to the login. Only the refresh token left: to the refresh route. */
export async function requireStaffToken(next: string): Promise<string> {
  const jar = await cookies();
  const at = jar.get(STAFF_ACCESS_COOKIE)?.value;
  if (at) return at;
  const q = `?next=${encodeURIComponent(next)}`;
  redirect(jar.get(STAFF_REFRESH_COOKIE)?.value ? `${REFRESH}${q}` : `${LOGIN}${q}`);
}
