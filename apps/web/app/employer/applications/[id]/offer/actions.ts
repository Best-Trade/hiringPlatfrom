'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../../../lib/api';
import { createOffer, sendOffer, updateOffer, withdrawOffer, type OfferInput } from '../../../../../lib/post-hire';
import { requireStaffToken } from '../../../../../lib/staff-session';

export interface OfferState {
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Saves the draft; with "send" it then sends it. One form, so nothing typed is lost between the two. */
export async function offerAction(_prev: OfferState, form: FormData): Promise<OfferState> {
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const applicationId = text('application_id');
  if (!UUID.test(applicationId)) return { error: 'الطلب مش صح.' };
  const here = `/employer/applications/${applicationId}/offer`;
  const token = await requireStaffToken(here);

  const title = text('title');
  const start_date = text('start_date');
  const salary = Number(text('salary_amount'));
  const schedule_text = text('schedule_text');
  if (!title) return { error: 'اكتب المسمى.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start_date)) return { error: 'اختار تاريخ البداية.' };
  if (!(salary > 0)) return { error: 'اكتب المرتب بالأرقام.' };
  if (!schedule_text) return { error: 'اكتب المواعيد.' };
  const optional = Object.fromEntries(
    ['commission_text', 'benefits_text', 'targets_text'].map((k) => [k, text(k)] as const).filter(([, v]) => v),
  );
  const body: OfferInput = {
    title,
    start_date,
    salary_amount: salary,
    salary_basis: text('salary_basis') === 'gross' ? 'gross' : 'net',
    schedule_text,
    probation_months: Number(text('probation_months') || 3),
    ...optional,
  };
  const send = form.get('intent') === 'send';
  let outcome = 'saved=1';
  try {
    const id = text('offer_id');
    const saved = id ? await updateOffer(id, body, token) : await createOffer(applicationId, body, token);
    if (!saved.ok) {
      if (saved.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(here)}`);
      return { error: saved.problem.message_ar };
    }
    if (send) {
      const sent = await sendOffer(saved.data.id, Number(text('expiry_days') || 3), token);
      if (!sent.ok) return { error: sent.problem.message_ar };
      outcome = sent.data.sms === 'sent' ? 'sent=1' : 'sent=nosms';
    }
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.' };
    throw e;
  }
  redirect(`${here}?${outcome}`);
}

export async function withdrawOfferAction(form: FormData): Promise<void> {
  const applicationId = String(form.get('application_id') ?? '');
  if (!UUID.test(applicationId)) redirect('/employer');
  const here = `/employer/applications/${applicationId}/offer`;
  const token = await requireStaffToken(here);
  let ok = false;
  try {
    ok = (await withdrawOffer(String(form.get('offer_id') ?? ''), token)).ok;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  redirect(`${here}?${ok ? 'withdrawn=1' : 'problem=1'}`);
}
