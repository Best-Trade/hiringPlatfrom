import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import type { Result } from '../../../lib/candidate';
import { requireStaffToken } from '../../../lib/staff-session';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A staff action from a plain form: back to the page with ?done=1 or ?problem=<the API's code>. */
export async function staffAct(here: string, act: (token: string) => Promise<Result<unknown>>): Promise<never> {
  const token = await requireStaffToken(here);
  let outcome = 'done=1';
  try {
    const r = await act(token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(here)}`);
      outcome = `problem=${encodeURIComponent(r.problem.code)}`;
    }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    outcome = 'problem=failed';
  }
  redirect(`${here}${here.includes('?') ? '&' : '?'}${outcome}`);
}
