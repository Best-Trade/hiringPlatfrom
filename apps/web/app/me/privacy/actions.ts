'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { CANDIDATE_APPEAL_KINDS, dateLabel } from '../../../lib/labels';
import { createAppeal, requestDeletion } from '../../../lib/privacy';
import { withdrawConsent } from '../../../lib/profile';
import { requireAccessToken } from '../../../lib/session';

export interface PrivacyState {
  done?: string;
  error?: string;
}

const HERE = '/me/privacy';
const NETWORK = 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.';
const RENEW = `/session/refresh?next=${encodeURIComponent(HERE)}`;

export async function appealAction(_prev: PrivacyState, form: FormData): Promise<PrivacyState> {
  const token = await requireAccessToken(HERE);
  const application_id = String(form.get('application_id') ?? '');
  const kind = String(form.get('kind') ?? '');
  const body = String(form.get('body') ?? '').trim();
  if (!application_id) return { error: 'اختار الطلب.' };
  if (!Object.hasOwn(CANDIDATE_APPEAL_KINDS, kind)) return { error: 'اختار نوع الاعتراض.' };
  if (body.length < 10) return { error: 'اكتب 10 حروف على الأقل.' };
  try {
    const r = await createAppeal({ kind, application_id, body }, token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(RENEW);
      return { error: r.problem.message_ar };
    }
  } catch (e) {
    if (e instanceof ApiError) return { error: NETWORK };
    throw e;
  }
  revalidatePath(HERE);
  return { done: 'الاعتراض اتسجّل. هيترد عليه خلال 5 أيام عمل.' };
}

export async function deletionAction(_prev: PrivacyState, form: FormData): Promise<PrivacyState> {
  const token = await requireAccessToken(HERE);
  if (form.get('confirm') !== 'on') return { error: 'علّم على التأكيد الأول.' };
  try {
    const r = await requestDeletion(token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(RENEW);
      return { error: r.problem.message_ar };
    }
    return { done: `طلب المسح اتسجّل. هيتنفّذ قبل ${dateLabel(r.data.due_at)}.` };
  } catch (e) {
    if (e instanceof ApiError) return { error: NETWORK };
    throw e;
  }
}

/** Withdrawal is final, so it needs the tick. */
export async function withdrawConsentAction(form: FormData): Promise<void> {
  const token = await requireAccessToken(HERE);
  if (form.get('confirm') !== 'on') redirect(`${HERE}?consent=confirm`);
  let outcome = 'withdrawn';
  try {
    const r = await withdrawConsent(String(form.get('id') ?? ''), token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(RENEW);
      outcome = 'failed';
    }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    outcome = 'failed';
  }
  redirect(`${HERE}?consent=${outcome}`);
}
