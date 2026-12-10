'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { staffLogin } from '../../../lib/company';
import { safeEmployerNext } from '../../../lib/safe-path';
import { setStaffSession } from '../../../lib/staff-session';

export interface StaffLoginState {
  error?: string;
  /** Put back after a refusal: React empties the form. */
  email?: string;
}

// One message for a wrong email and a wrong password (and a locked account): the screen never says which part was wrong.
const BAD = 'الإيميل أو الباسورد غلط، أو الحساب مقفول مؤقتًا. حاول تاني بعد شوية.';
const NETWORK = 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.';

export async function login(_prev: StaffLoginState, form: FormData): Promise<StaffLoginState> {
  const email = String(form.get('email') ?? '').trim();
  const password = String(form.get('password') ?? '');
  if (!email || !password) return { error: 'اكتب الإيميل والباسورد.', email };
  let tokens;
  try {
    const r = await staffLogin(email, password);
    if (!r.ok) return { error: r.problem.status === 401 || r.problem.status === 400 ? BAD : r.problem.message_ar, email };
    tokens = r.data;
  } catch (e) {
    if (e instanceof ApiError) return { error: NETWORK, email };
    throw e;
  }
  await setStaffSession(tokens);
  redirect(safeEmployerNext(String(form.get('next') ?? '')));
}
