'use server';

import { redirect } from 'next/navigation';
import { addOnboardingTask, setOnboardingItem } from '../../../../../lib/post-hire';
import { staffAct, UUID } from '../../staff-act';

const page = (form: FormData) => {
  const id = String(form.get('employee') ?? '');
  if (!UUID.test(id)) redirect('/employer/employees');
  return { id, here: `/employer/employees/${id}/onboarding` };
};

export async function itemAction(form: FormData): Promise<void> {
  const { here } = page(form);
  const status = String(form.get('status') ?? '');
  await staffAct(here, (t) => setOnboardingItem(String(form.get('item') ?? ''), { status }, t));
}

export async function addTaskAction(form: FormData): Promise<void> {
  const { id, here } = page(form);
  const title = String(form.get('title') ?? '').trim();
  if (!title) redirect(`${here}?problem=title_required`);
  const assignee = form.get('assignee') === 'manager' ? 'manager' : 'company';
  await staffAct(here, (t) => addOnboardingTask(id, { title, assignee }, t));
}
