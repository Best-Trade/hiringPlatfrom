'use server';

import { redirect } from 'next/navigation';
import { saveSetting } from '../../../lib/admin';
import { actAsAdmin } from '../../../lib/admin-page';

const HERE = '/admin/settings';

export async function saveSettingAction(form: FormData): Promise<void> {
  const key = String(form.get('key') ?? '');
  const raw = String(form.get('value') ?? '').trim();
  if (!/^\d{1,6}$/.test(raw)) redirect(`${HERE}?problem=number_required`);
  await actAsAdmin(HERE, (t) => saveSetting(key, Number(raw), t));
}
