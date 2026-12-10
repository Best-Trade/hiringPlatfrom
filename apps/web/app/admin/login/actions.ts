'use server';

import { redirect } from 'next/navigation';
import { adminLogin, getReviewQueue } from '../../../lib/admin';
import { setAdminSession } from '../../../lib/admin-session';
import { ApiError } from '../../../lib/api';
import { staffLogout } from '../../../lib/company';
import { toOtpCode } from '../../../lib/phone';
import { safeAdminNext } from '../../../lib/safe-path';

export interface AdminLoginState {
  error?: string;
  email?: string;
}

const BAD = 'الإيميل أو الباسورد أو الكود غلط، أو الحساب مقفول مؤقتًا. حاول تاني بعد شوية.';
const NETWORK = 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.';

export async function signInAdmin(_prev: AdminLoginState, form: FormData): Promise<AdminLoginState> {
  const email = String(form.get('email') ?? '').trim();
  const password = String(form.get('password') ?? '');
  const totp = toOtpCode(String(form.get('totp') ?? ''));
  if (!email || !password) return { error: 'اكتب الإيميل والباسورد.', email };
  if (!totp) return { error: 'كود التطبيق 6 أرقام.', email };
  let tokens;
  try {
    const r = await adminLogin(email, password, totp);
    if (!r.ok) return { error: r.problem.code === 'totp_not_set_up' ? r.problem.message_ar : BAD, email };
    tokens = r.data;
    // The same API call signs in company staff. Only an account that can read the admin queue is kept.
    const check = await getReviewQueue(tokens.access_token);
    if (!check.ok) {
      await staffLogout(tokens.refresh_token);
      return { error: 'الحساب ده مش حساب مشرف.', email };
    }
  } catch (e) {
    if (e instanceof ApiError) return { error: NETWORK, email };
    throw e;
  }
  await setAdminSession(tokens);
  redirect(safeAdminNext(String(form.get('next') ?? '')));
}
