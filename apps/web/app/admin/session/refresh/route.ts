import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { clearAdminSession, readAdminRefreshToken, setAdminSession } from '../../../../lib/admin-session';
import { ApiError } from '../../../../lib/api';
import { staffRefresh } from '../../../../lib/company';
import { safeAdminNext } from '../../../../lib/safe-path';

// Renews the admin access token and returns to the page that asked; a refused refresh token ends the session.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const next = safeAdminNext(request.nextUrl.searchParams.get('next'));
  const rt = await readAdminRefreshToken();
  let target = `/admin/login?next=${encodeURIComponent(next)}`;
  if (rt) {
    try {
      const r = await staffRefresh(rt);
      if (r.ok) {
        await setAdminSession(r.data);
        target = next;
      } else {
        await clearAdminSession();
      }
    } catch (e) {
      if (e instanceof ApiError) target = next;
    }
  }
  redirect(target);
}
