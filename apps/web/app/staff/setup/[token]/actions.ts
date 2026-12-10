'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../../lib/api';
import { staffSetPassword } from '../../../../lib/company';
import { isLinkToken } from '../../../../lib/link-token';

export interface SetupState {
  error?: string;
  /** Which field to mark. */
  field?: 'password' | 'confirm';
}

const NETWORK = 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.';

export async function setPassword(_prev: SetupState, form: FormData): Promise<SetupState> {
  const token = String(form.get('token') ?? '');
  const password = String(form.get('password') ?? '');
  if (!isLinkToken(token)) return { error: 'اللينك ده مش صحيح.' };
  // The API's own limits (PasswordSetupBody).
  if (password.length < 10) return { error: 'الباسورد لازم يكون 10 حروف على الأقل.', field: 'password' };
  if (password.length > 256) return { error: 'الباسورد طويل أوي (256 حرف بالكتير).', field: 'password' };
  if (password !== String(form.get('confirm') ?? '')) return { error: 'الباسوردين مش زي بعض.', field: 'confirm' };
  try {
    const r = await staffSetPassword(token, password);
    if (!r.ok) return { error: r.problem.message_ar };
  } catch (e) {
    if (e instanceof ApiError) return { error: NETWORK };
    throw e;
  }
  redirect('/employer/login?setup=1');
}
