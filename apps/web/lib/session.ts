import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

// The candidate's session lives in two httpOnly cookies set by the web server: the short access token and the refresh token.
// Page scripts cannot read them, and the API address and tokens are never put in the page. Cookies can only be written in
// a server action or a route handler (not while a page renders), so an expired access token sends the browser through
// /session/refresh, which renews it and comes back.

export const ACCESS_COOKIE = 'hp_at';
export const REFRESH_COOKIE = 'hp_rt';
const REFRESH_DAYS = 30;

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

const base = () => ({ httpOnly: true, sameSite: 'lax' as const, path: '/', secure: process.env.NODE_ENV === 'production' });

export async function setSession(t: Tokens): Promise<void> {
  const jar = await cookies();
  jar.set(ACCESS_COOKIE, t.access_token, { ...base(), maxAge: Math.max(30, t.expires_in - 10) });
  jar.set(REFRESH_COOKIE, t.refresh_token, { ...base(), maxAge: REFRESH_DAYS * 24 * 3600 });
}

export async function clearSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
}

export async function readRefreshToken(): Promise<string | undefined> {
  return (await cookies()).get(REFRESH_COOKIE)?.value;
}

/**
 * The access token for a page that needs a signed-in candidate. No session: to /login. Only the refresh token left
 * (the access token expired): to /session/refresh. Both come back to `next` afterwards.
 */
export async function requireAccessToken(next: string): Promise<string> {
  const jar = await cookies();
  const at = jar.get(ACCESS_COOKIE)?.value;
  if (at) return at;
  const q = `?next=${encodeURIComponent(next)}`;
  redirect(jar.get(REFRESH_COOKIE)?.value ? `/session/refresh${q}` : `/login${q}`);
}

/** Whether a visitor looks signed in (for the header link only; the API decides what a token is worth). */
export async function hasSession(): Promise<boolean> {
  const jar = await cookies();
  return Boolean(jar.get(ACCESS_COOKIE)?.value || jar.get(REFRESH_COOKIE)?.value);
}
