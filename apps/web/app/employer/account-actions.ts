'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../lib/api';
import {
  cancelSubscription,
  inviteTeamMember,
  requestVerification,
  resolveAppeal,
  respondToHide,
  submitHireOutcome,
  type HireOutcomeBody,
} from '../../lib/company';
import { staffAccessTokenOrNull } from '../../lib/staff-session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs one call from a form on `back`, then returns there with ?done=<key> or ?problem=<key>. */
async function run(
  back: string,
  done: string,
  call: (token: string) => Promise<{ ok: true } | { ok: false; problem: { status: number; code: string } }>,
  keep = '',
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
  redirect(`${back}?${q}${q.startsWith('problem') ? keep : ''}`);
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

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function inviteTeamAction(form: FormData): Promise<void> {
  const email = String(form.get('email') ?? '').trim();
  const role = String(form.get('role') ?? '');
  const jobIds = form
    .getAll('job_ids')
    .map(String)
    .filter((j) => UUID.test(j));
  const keep = `&email=${encodeURIComponent(email)}&role=${encodeURIComponent(role)}`;
  if (!EMAIL.test(email) || email.length > 254) redirect(`/employer/team?problem=email_bad${keep}`);
  if (role !== 'recruiter' && role !== 'dept_manager') redirect(`/employer/team?problem=role_bad${keep}`);
  await run(
    '/employer/team',
    'invited',
    (t) =>
      inviteTeamMember(
        { email, role: role as 'recruiter' | 'dept_manager', ...(role === 'dept_manager' && jobIds.length ? { job_ids: jobIds } : {}) },
        t,
      ),
    keep,
  );
}

const pick = (form: FormData, key: string, allowed: string[]): string | undefined => {
  const v = String(form.get(key) ?? '');
  return allowed.includes(v) ? v : undefined;
};
export async function hireOutcomeAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const back = '/employer/hire-results';
  if (!UUID.test(id)) redirect(`${back}?problem=failed`);
  const employed = String(form.get('still_employed') ?? '');
  if (employed !== 'yes' && employed !== 'no') redirect(`${back}?problem=employed_missing`);
  const note = String(form.get('note') ?? '').trim();
  if (note.length > 1000) redirect(`${back}?problem=note_long`);
  const body: HireOutcomeBody = { still_employed: employed === 'yes' };
  if (employed === 'yes') {
    const probation = pick(form, 'passed_probation', ['yes', 'no', 'no_probation']);
    const targets = pick(form, 'met_targets', ['yes', 'partially', 'no', 'no_targets']);
    if (!probation || !targets) redirect(`${back}?problem=answers_missing`);
    body.passed_probation = probation as HireOutcomeBody['passed_probation'];
    body.met_targets = targets as HireOutcomeBody['met_targets'];
  } else {
    const leftBy = pick(form, 'left_by', ['employee', 'company']);
    if (!leftBy) redirect(`${back}?problem=left_by_missing`);
    body.left_by = leftBy as HireOutcomeBody['left_by'];
    const reason = pick(form, 'leave_reason', ['better_offer', 'schedule_location', 'performance', 'personal', 'unknown', 'other']);
    if (reason) body.leave_reason = reason as HireOutcomeBody['leave_reason'];
  }
  if (note) body.note = note;
  await run(back, 'saved', (t) => submitHireOutcome(id, body, t));
}
