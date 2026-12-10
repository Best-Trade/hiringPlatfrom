'use server';

import { redirect } from 'next/navigation';
import { resolveAppeal } from '../../../lib/admin';
import { actAsAdmin } from '../../../lib/admin-page';

const HERE = '/admin/appeals';

export async function resolveAppealAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const decision = form.get('decision') === 'accepted' ? 'accepted' : 'rejected';
  const resolution_note = String(form.get('note') ?? '').trim();
  if (resolution_note.length < 10) redirect(`${HERE}?problem=note_required`);
  await actAsAdmin(HERE, (t) => resolveAppeal(id, { decision, resolution_note }, t));
}
