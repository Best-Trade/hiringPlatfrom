'use server';

import { redirect } from 'next/navigation';
import { decideVerification, newSetupLink, recordPayment, recordVerificationCall, startTrial } from '../../../../lib/admin';
import { actAsAdmin } from '../../../../lib/admin-page';
import { requireAdminToken } from '../../../../lib/admin-session';
import { ApiError } from '../../../../lib/api';

const HERE = '/admin/companies/all';
const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();

export async function trialAction(form: FormData): Promise<void> {
  const founding_partner = form.get('founding') === 'on';
  await actAsAdmin(HERE, (t) => startTrial(text(form, 'id'), { plan: text(form, 'plan'), founding_partner }, t));
}

export async function paymentAction(form: FormData): Promise<void> {
  const amount = text(form, 'amount');
  const provider_ref = text(form, 'ref');
  const days = text(form, 'days');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(amount) || !/^\d{1,3}$/.test(days) || provider_ref.length < 3)
    redirect(`${HERE}?problem=payment_incomplete`);
  const body = { plan: text(form, 'plan'), amount_egp: Number(amount), provider_ref, days: Number(days) };
  await actAsAdmin(HERE, (t) => recordPayment(text(form, 'id'), body, t));
}

export async function callAction(form: FormData): Promise<void> {
  const phone_called = text(form, 'phone');
  if (phone_called.length < 5) redirect(`${HERE}?problem=phone_required`);
  await actAsAdmin(HERE, (t) => recordVerificationCall(text(form, 'id'), { result: text(form, 'result'), phone_called }, t));
}

export async function verificationAction(form: FormData): Promise<void> {
  const decision = text(form, 'decision');
  const reason_code = text(form, 'reason_code');
  if (decision !== 'verified' && !reason_code) redirect(`${HERE}?problem=reason_required`);
  const body = { decision, ...(decision === 'verified' ? {} : { reason_code }) };
  await actAsAdmin(HERE, (t) => decideVerification(text(form, 'id'), body, t));
}

export interface LinkState {
  error?: string;
  /** A credential: answered to this form only, never put in an address or a cookie. */
  link?: string;
}

export async function setupLinkAction(_prev: LinkState, form: FormData): Promise<LinkState> {
  const token = await requireAdminToken(HERE);
  try {
    const r = await newSetupLink(text(form, 'staff_id'), token);
    if (r.ok) return { link: r.data.setup_link };
    if (r.problem.status === 401) redirect(`/admin/session/refresh?next=${encodeURIComponent(HERE)}`);
    return { error: r.problem.message_ar };
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نعمل اللينك دلوقتي. جرّب تاني.' };
    throw e;
  }
}
