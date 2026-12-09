'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { logoutApi, withdrawApplication } from '../../../lib/candidate';
import { ACCESS_COOKIE, clearSession, readRefreshToken } from '../../../lib/session';

const HERE = '/me/applications';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withdraw(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) redirect(`/session/refresh?next=${encodeURIComponent(HERE)}`);
  if (!UUID.test(id)) redirect(`${HERE}?problem=bad_request`);
  let flag: string;
  try {
    const r = await withdrawApplication(id, token);
    if (r.ok) flag = 'withdrawn=1';
    else if (r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(HERE)}`);
    else flag = `problem=${r.problem.status === 409 ? 'not_withdrawable' : 'failed'}`;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    flag = 'problem=failed';
  }
  redirect(`${HERE}?${flag}`);
}

export async function logout(): Promise<void> {
  const rt = await readRefreshToken();
  if (rt) await logoutApi(rt).catch(() => undefined); // the cookies go either way
  await clearSession();
  redirect('/');
}
