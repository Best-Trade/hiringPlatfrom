'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../lib/api';
import { requestOtp, verifyOtp } from '../../lib/candidate';
import { toE164, toOtpCode } from '../../lib/phone';
import { safeNext } from '../../lib/safe-path';
import { setSession } from '../../lib/session';

export interface LoginState {
  step: 'phone' | 'code';
  /** Only after the code was requested: the number the code went to, in the form the API wants. */
  phone?: string;
  error?: string;
  /** What was typed, when the number is refused: React empties the form, so it is put back. */
  typed?: string;
}

const NETWORK = 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.';

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const intent = String(form.get('intent') ?? '');
  if (intent === 'back') return { step: 'phone' };

  if (intent === 'send') {
    const typed = String(form.get('phone') ?? '');
    const phone = toE164(typed);
    if (!phone) return { step: 'phone', error: 'اكتب رقم موبايل مصري صح، زي 01012345678.', typed };
    try {
      const r = await requestOtp(phone);
      if (!r.ok) return { step: 'phone', error: r.problem.message_ar, typed };
    } catch (e) {
      if (e instanceof ApiError) return { step: 'phone', error: NETWORK, typed };
      throw e;
    }
    return { step: 'code', phone };
  }

  // intent === 'verify'
  const phone = toE164(String(form.get('phone') ?? ''));
  if (!phone) return { step: 'phone', error: 'اكتب رقم الموبايل من الأول.' };
  const code = toOtpCode(String(form.get('code') ?? ''));
  if (!code) return { step: 'code', phone, error: 'الكود 6 أرقام.' };
  let tokens;
  try {
    const r = await verifyOtp(phone, code);
    if (!r.ok)
      return { step: 'code', phone, error: r.problem.status === 401 ? 'الكود مش صح أو انتهى. اطلب كود جديد.' : r.problem.message_ar };
    tokens = r.data;
  } catch (e) {
    if (e instanceof ApiError) return { step: 'code', phone, error: NETWORK };
    throw e;
  }
  await setSession(tokens);
  redirect(safeNext(String(form.get('next') ?? '')));
}
