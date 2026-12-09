'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../lib/api';
import { cancelSubscription, requestVerification, resolveAppeal, respondToHide } from '../../lib/company';
import { staffAccessTokenOrNull } from '../../lib/staff-session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs one call from a form on `back`, then returns there with ?done=<key> or ?problem=<key>. */
async function run(
  back: string,
  done: string,
  call: (token: string) => Promise<{ ok: true } | { ok: false; problem: { status: number; code: string } }>,
): Promise<never> {
  const token = await staffAccessTokenOrNull();
  if (!token) redirect(`/employer/session/refresh?next=${encodeURIComponent(back)}`);
  let q: string;
  try {
    const r = await call(token);
    if (r.ok) q = `done=${done}`;
    else if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(back)}`);
    else if (r.problem.status === 403) q = 'problem=forbidden';
    else if (r.problem.status === 409) q = `problem=${r.problem.code}`;
    else q = 'problem=failed';
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    q = 'problem=failed';
  }
  redirect(`${back}?${q}`);
}

export async function cancelSubscriptionAction(): Promise<void> {
  await run('/employer/subscription', 'cancelled', (t) => cancelSubscription(t));
}
export async function requestVerificationAction(): Promise<void> {
  await run('/employer/verification', 'requested', (t) => requestVerification(t));
}
export async function respondToHideAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const response = String(form.get('response') ?? '').trim();
  if (!UUID.test(id)) redirect('/employer/hidden-jobs?problem=failed');
  if (response.length < 10) redirect('/employer/hidden-jobs?problem=response_short');
  await run('/employer/hidden-jobs', 'responded', (t) => respondToHide(id, response, t));
}
export async function resolveAppealAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const decision = String(form.get('decision') ?? '');
  const note = String(form.get('resolution_note') ?? '').trim();
  if (!UUID.test(id) || !['accepted', 'rejected'].includes(decision)) redirect('/employer/appeals?problem=failed');
  if (!note) redirect('/employer/appeals?problem=note_required');
  await run('/employer/appeals', 'resolved', (t) =>
    resolveAppeal(id, { decision: decision as 'accepted' | 'rejected', resolution_note: note }, t),
  );
}
