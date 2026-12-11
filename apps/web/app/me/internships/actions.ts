'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import type { Result } from '../../../lib/candidate';
import { acceptTerms, confirmStipend, submitWork } from '../../../lib/internships';
import { requireAccessToken } from '../../../lib/session';

const HERE = '/me/internships';

async function act(done: string, run: (token: string) => Promise<Result<unknown>>): Promise<never> {
  const token = await requireAccessToken(HERE);
  let outcome = `done=${done}`;
  try {
    const r = await run(token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(HERE)}`);
      outcome = 'problem=1';
    }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    outcome = 'problem=1';
  }
  redirect(`${HERE}?${outcome}`);
}

export async function acceptTermsAction(form: FormData): Promise<void> {
  await act('terms', (t) => acceptTerms(String(form.get('id') ?? ''), t));
}

export async function stipendAction(form: FormData): Promise<void> {
  const received = form.get('received') === 'yes';
  await act(received ? 'received' : 'reported', (t) => confirmStipend(String(form.get('id') ?? ''), received, t));
}

export async function workAction(form: FormData): Promise<void> {
  const title = String(form.get('title') ?? '').trim();
  const link = String(form.get('link') ?? '').trim();
  if (title.length < 2 || !link.startsWith('https://')) redirect(`${HERE}?problem=work`);
  await act('work', (t) => submitWork(String(form.get('id') ?? ''), { title, link }, t));
}
