'use server';

import { redirect } from 'next/navigation';
import { decideProbation, END_REASONS, RATINGS, submitReview, TARGETS_MET } from '../../../../../lib/post-hire';
import { staffAct, UUID } from '../../staff-act';

const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();
const page = (form: FormData) => {
  const id = text(form, 'employee');
  if (!UUID.test(id)) redirect('/employer/employees');
  return { id, here: `/employer/employees/${id}/probation` };
};

export async function reviewAction(form: FormData): Promise<void> {
  const { here } = page(form);
  const rating = text(form, 'rating');
  if (!Object.hasOwn(RATINGS, rating)) redirect(`${here}?problem=rating_required`);
  const note = text(form, 'note');
  await staffAct(here, (t) => submitReview(text(form, 'review'), { rating, ...(note ? { note } : {}) }, t));
}

export async function decisionAction(form: FormData): Promise<void> {
  const { id, here } = page(form);
  const outcome = text(form, 'outcome');
  const targets_met = text(form, 'targets_met');
  const end_reason = text(form, 'end_reason');
  const note = text(form, 'note');
  if (outcome !== 'confirm' && outcome !== 'end') redirect(`${here}?problem=outcome_required`);
  if (!Object.hasOwn(TARGETS_MET, targets_met)) redirect(`${here}?problem=targets_required`);
  if (outcome === 'end' && !Object.hasOwn(END_REASONS, end_reason)) redirect(`${here}?problem=end_reason_required`);
  await staffAct(here, (t) =>
    decideProbation(id, { outcome, targets_met, ...(outcome === 'end' ? { end_reason } : {}), ...(note ? { note } : {}) }, t),
  );
}
