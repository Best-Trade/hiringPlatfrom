'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { DECLINE_REASONS, respondToOffer } from '../../../lib/post-hire';

export async function offerResponseAction(form: FormData): Promise<void> {
  const token = String(form.get('token') ?? '');
  if (!/^[0-9a-f]{48}$/.test(token)) redirect('/');
  const here = `/o/${token}`;
  const accept = form.get('answer') === 'accept';
  const reason = String(form.get('reason') ?? '');
  let outcome = 'problem=1';
  try {
    const r = await respondToOffer(token, {
      accept,
      ...(!accept && Object.hasOwn(DECLINE_REASONS, reason) ? { decline_reason: reason } : {}),
    });
    if (r.ok) outcome = `done=${r.data.result}`;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  redirect(`${here}?${outcome}`);
}
