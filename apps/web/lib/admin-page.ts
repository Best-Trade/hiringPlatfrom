import { redirect } from 'next/navigation';
import { requireAdminToken } from './admin-session';
import { ApiError } from './api';
import type { Result } from './candidate';

const again = (here: string) => `/admin/session/refresh?next=${encodeURIComponent(here)}`;

/** A list for an admin page: null when it could not be loaded. An expired session is renewed. */
export async function loadForAdmin<T>(here: string, load: (token: string) => Promise<Result<T>>): Promise<T | null> {
  const token = await requireAdminToken(here);
  try {
    const r = await load(token);
    if (r.ok) return r.data;
    if (r.problem.status === 401) redirect(again(here));
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  return null;
}

/** An admin decision: back to the list with ?done=1 or ?problem=<the API's code>. */
export async function actAsAdmin(here: string, act: (token: string) => Promise<Result<unknown>>): Promise<never> {
  const token = await requireAdminToken(here);
  let outcome = 'done=1';
  try {
    const r = await act(token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(again(here));
      outcome = `problem=${encodeURIComponent(r.problem.code)}`;
    }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    outcome = 'problem=failed';
  }
  redirect(`${here}?${outcome}`);
}
