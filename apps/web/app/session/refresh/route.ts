import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { ApiError } from '../../../lib/api';
import { refreshTokens } from '../../../lib/candidate';
import { safeNext } from '../../../lib/safe-path';
import { clearSession, readRefreshToken, setSession } from '../../../lib/session';

// Renews the access token, then returns to the page that asked. Cookies can be written here and not while a page renders.
// A refresh token that the API refuses (expired, already used) ends the session: back to sign-in, nothing is kept.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const next = safeNext(request.nextUrl.searchParams.get('next'));
  const rt = await readRefreshToken();
  let target = `/login?next=${encodeURIComponent(next)}`;
  if (rt) {
    try {
      const r = await refreshTokens(rt);
      if (r.ok) {
        await setSession(r.data);
        target = next;
      } else {
        await clearSession();
      }
    } catch (e) {
      // The API could not be reached: keep the session and show the page's own error state instead of signing the user out.
      if (e instanceof ApiError) target = next;
    }
  }
  redirect(target);
}
