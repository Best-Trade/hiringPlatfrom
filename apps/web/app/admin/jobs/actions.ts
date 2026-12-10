'use server';

import { redirect } from 'next/navigation';
import { reviewJob } from '../../../lib/admin';
import { clearAdminSession, readAdminRefreshToken, requireAdminToken } from '../../../lib/admin-session';
import { ApiError } from '../../../lib/api';
import { staffLogout } from '../../../lib/company';
import { JOB_RETURN_REASONS } from '../../../lib/labels';

const HERE = '/admin/jobs';

export async function reviewAction(form: FormData): Promise<void> {
  const token = await requireAdminToken(HERE);
  const id = String(form.get('id') ?? '');
  const decision = form.get('decision') === 'publish' ? 'publish' : 'return_to_company';
  const reason = String(form.get('reason_code') ?? '');
  const note = String(form.get('note') ?? '').trim();
  if (decision === 'return_to_company' && !Object.hasOwn(JOB_RETURN_REASONS, reason)) redirect(`${HERE}?problem=reason_required`);
  let outcome: string;
  try {
    const r = await reviewJob(
      id,
      decision === 'publish' ? { decision } : { decision, reason_code: reason, ...(note ? { note } : {}) },
      token,
    );
    if (r.ok) outcome = `done=${decision}`;
    else if (r.problem.status === 401) redirect(`/admin/session/refresh?next=${encodeURIComponent(HERE)}`);
    else outcome = `problem=${encodeURIComponent(r.problem.code)}`;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    outcome = 'problem=failed';
  }
  redirect(`${HERE}?${outcome}`);
}

export async function adminLogout(): Promise<void> {
  const rt = await readAdminRefreshToken();
  if (rt) await staffLogout(rt).catch(() => undefined);
  await clearAdminSession();
  redirect('/admin/login');
}
