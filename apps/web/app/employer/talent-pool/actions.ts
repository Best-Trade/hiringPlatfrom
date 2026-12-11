'use server';

import { redirect } from 'next/navigation';
import { addToPool, removeFromPool, updatePoolEntry } from '../../../lib/talent';
import { staffAct, UUID } from '../employees/staff-act';

const HERE = '/employer/talent-pool';
const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();

export async function saveEntryAction(form: FormData): Promise<void> {
  const rating = text(form, 'rating');
  await staffAct(HERE, (t) =>
    updatePoolEntry(text(form, 'id'), { folder: text(form, 'folder').slice(0, 60), rating: rating ? Number(rating) : null }, t),
  );
}

export async function removeEntryAction(form: FormData): Promise<void> {
  await staffAct(HERE, (t) => removeFromPool(text(form, 'id'), t));
}

export async function addToPoolAction(form: FormData): Promise<void> {
  const application = text(form, 'application');
  if (!UUID.test(application)) redirect(HERE);
  await staffAct(HERE, (t) => addToPool(application, t));
}
