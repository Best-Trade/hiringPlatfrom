import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { ApiError } from '../../../../lib/api';
import { staffRefresh } from '../../../../lib/company';
import { safeEmployerNext } from '../../../../lib/safe-path';
import { clearStaffSession, readStaffRefreshToken, setStaffSession } from '../../../../lib/staff-session';

// Renews the staff access token and returns to the page that asked; a refused refresh token ends the session.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const next = safeEmployerNext(request.nextUrl.searchParams.get('next'));
  const rt = await readStaffRefreshToken();
  let target = `/employer/login?next=${encodeURIComponent(next)}`;
  if (rt) {
    try {
      const r = await staffRefresh(rt);
      if (r.ok) {
        await setStaffSession(r.data);
        target = next;
      } else {
        await clearStaffSession();
      }
    } catch (e) {
      if (e instanceof ApiError) target = next;
    }
  }
  redirect(target);
}
