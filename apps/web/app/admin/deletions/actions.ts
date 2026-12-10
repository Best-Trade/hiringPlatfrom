'use server';

import { redirect } from 'next/navigation';
import { executeDeletion } from '../../../lib/admin';
import { actAsAdmin } from '../../../lib/admin-page';

const HERE = '/admin/deletions';

export async function executeDeletionAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  if (form.get('confirm') !== 'on') redirect(`${HERE}?problem=confirm_required`);
  await actAsAdmin(HERE, (t) => executeDeletion(id, t));
}
