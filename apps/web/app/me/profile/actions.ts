'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import type { Result } from '../../../lib/candidate';
import { actOnFact, updateProfile } from '../../../lib/profile';
import { requireAccessToken } from '../../../lib/session';

const HERE = '/me/profile';

export interface ProfileState {
  done?: boolean;
  error?: string;
}

export async function saveProfileAction(_prev: ProfileState, form: FormData): Promise<ProfileState> {
  const token = await requireAccessToken(HERE);
  // The API takes only the fields given, and none of them can be emptied.
  const body: Record<string, string> = {};
  for (const k of ['full_name', 'city', 'area', 'email', 'job_search_status']) {
    const v = String(form.get(k) ?? '').trim();
    if (v) body[k] = v;
  }
  if (Object.keys(body).length === 0) return { error: 'اكتب حاجة الأول.' };
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return { error: 'اكتب إيميل صح أو سيبه فاضي.' };
  try {
    const r = await updateProfile(body, token);
    if (r.ok) return { done: true };
    if (r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(HERE)}`);
    return { error: r.problem.message_ar };
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.' };
    throw e;
  }
}

export async function factAction(form: FormData): Promise<void> {
  const token = await requireAccessToken(HERE);
  const id = String(form.get('id') ?? '');
  const action = form.get('action') === 'delete' ? 'delete' : 'confirm';
  let r: Result<unknown>;
  try {
    r = await actOnFact(id, action, token);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    redirect(`${HERE}?problem=1`);
  }
  if (!r.ok && r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(HERE)}`);
  redirect(r.ok ? HERE : `${HERE}?problem=1`);
}
