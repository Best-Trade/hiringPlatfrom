'use server';

import { notFound, redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { ABSENCE_RESPONSES, isLinkToken, respondToAbsence, type AbsenceResponse } from '../../../lib/links';

const KNOWN = new Set(['already_answered', 'response_window_closed', 'note_too_long']);

/** The answer to an absence record. The token comes from a hidden field and is checked for its shape before it is used in an address. */
export async function absenceAnswer(form: FormData): Promise<void> {
  const token = String(form.get('token') ?? '');
  if (!isLinkToken(token)) notFound();
  const here = `/a/${token}`;
  const response = String(form.get('response') ?? '') as AbsenceResponse;
  if (!ABSENCE_RESPONSES.includes(response)) redirect(`${here}?problem=choose_response`);
  const note = String(form.get('note') ?? '')
    .trim()
    .slice(0, 500);

  let flag: string;
  try {
    const r = await respondToAbsence(token, { response, note: note || undefined });
    if (r.ok) flag = 'done=1';
    else if (r.problem.status === 410 || r.problem.status === 404) notFound();
    else flag = `problem=${KNOWN.has(r.problem.code) ? r.problem.code : 'failed'}`;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    flag = 'problem=failed';
  }
  redirect(`${here}?${flag}`);
}
