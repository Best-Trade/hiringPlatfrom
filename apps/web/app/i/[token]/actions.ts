'use server';

import { notFound, redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { actOnInterviewLink, isLinkToken, type InterviewAction } from '../../../lib/links';

const KNOWN = new Set([
  'confirm_deadline_passed',
  'slot_passed',
  'interview_not_open',
  'invalid_slot',
  'apology_window_closed',
  'note_too_long',
]);
const text = (form: FormData): string | undefined => {
  const t = String(form.get('text') ?? '')
    .trim()
    .slice(0, 500);
  return t || undefined;
};

/** One action from the interview page. The token comes from a hidden field and is checked for its shape before it is used in an address. */
export async function interviewAction(form: FormData): Promise<void> {
  const token = String(form.get('token') ?? '');
  if (!isLinkToken(token)) notFound();
  const here = `/i/${token}`;
  const kind = String(form.get('kind') ?? '');

  let body: InterviewAction;
  if (kind === 'confirm') {
    const raw = form.get('slot');
    const i = raw === null ? NaN : Number(raw);
    if (!Number.isInteger(i) || i < 0 || i > 5) redirect(`${here}?problem=choose_slot`);
    body = { action: 'choose_slot', slot_index: i };
  } else if (kind === 'reschedule') {
    body = { action: 'request_reschedule', suggested_time: text(form) };
  } else if (kind === 'decline' || kind === 'apologize') {
    body = { action: 'cancel', reason: text(form) };
  } else {
    redirect(`${here}?problem=failed`);
  }

  let flag: string;
  try {
    const r = await actOnInterviewLink(token, body);
    if (r.ok) flag = `done=${kind}`;
    else if (r.problem.status === 410 || r.problem.status === 404) notFound();
    else flag = `problem=${KNOWN.has(r.problem.code) ? r.problem.code : 'failed'}`;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    flag = 'problem=failed';
  }
  redirect(`${here}?${flag}`);
}
