'use server';

import { redirect } from 'next/navigation';
import { completeInternship, END_OUTCOMES, markStipendPaid, mentorReview, reviewWork } from '../../../../lib/internships';
import { staffAct } from '../../employees/staff-act';

const HERE = '/employer/internships/tracker';
const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();
/** The intern and tab the form was on; only that shape is accepted back into the address. */
const from = (form: FormData) => {
  const back = text(form, 'back');
  return /^intern=[A-Za-z0-9%-]{1,60}&tab=[a-z]{2,10}$/.test(back) ? `${HERE}?${back}` : HERE;
};

const withQuery = (path: string, q: string) => `${path}${path.includes('?') ? '&' : '?'}${q}`;

export async function paidAction(form: FormData): Promise<void> {
  await staffAct(from(form), (t) => markStipendPaid(text(form, 'id'), t));
}

export async function mentorAction(form: FormData): Promise<void> {
  const rating = text(form, 'rating');
  const note = text(form, 'note');
  if (!rating || note.length < 10) redirect(withQuery(from(form), 'problem=mentor_note'));
  await staffAct(from(form), (t) => mentorReview(text(form, 'id'), { rating, note }, t));
}

export async function workReviewAction(form: FormData): Promise<void> {
  const feedback = text(form, 'feedback');
  if (feedback.length < 5) redirect(withQuery(from(form), 'problem=feedback_required'));
  const body = { accepted: form.get('accepted') === 'yes', feedback, portfolio_allowed: form.get('portfolio') === 'on' };
  await staffAct(from(form), (t) => reviewWork(text(form, 'id'), body, t));
}

export async function endAction(form: FormData): Promise<void> {
  const outcome = text(form, 'outcome');
  const recommendation = text(form, 'recommendation');
  if (!Object.hasOwn(END_OUTCOMES, outcome)) redirect(withQuery(from(form), 'problem=outcome_required'));
  if (outcome === 'recommendation' && recommendation.length < 30) redirect(withQuery(from(form), 'problem=recommendation_short'));
  await staffAct(from(form), (t) =>
    completeInternship(text(form, 'id'), { outcome, ...(recommendation.length >= 30 ? { recommendation } : {}) }, t),
  );
}
