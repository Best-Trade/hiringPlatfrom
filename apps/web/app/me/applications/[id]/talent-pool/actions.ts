'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../../../lib/api';
import { requireAccessToken } from '../../../../../lib/session';
import { joinPool } from '../../../../../lib/talent';

export async function joinPoolAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const here = `/me/applications/${encodeURIComponent(id)}/talent-pool`;
  const token = await requireAccessToken(here);
  if (form.get('agree') !== 'on') redirect(`${here}?problem=agree`);
  let ok = false;
  try {
    const r = await joinPool(id, String(form.get('version') ?? ''), token);
    if (!r.ok && r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(here)}`);
    ok = r.ok;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  redirect(`${here}${ok ? '' : '?problem=failed'}`);
}
