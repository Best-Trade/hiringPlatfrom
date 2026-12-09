import { presentSchedule } from '../../shared/presenters.js';
import type { ReviewQueueRow } from './admin-job.repository.js';
import type { JobRow } from './job.repository.js';

/** The spec's Job (the company's view). */
export function presentJob(r: JobRow) {
  return {
    id: r.id,
    slug: r.slug,
    status: r.status,
    category: r.category,
    job_title_id: r.job_title_id,
    title: r.title,
    description: r.description,
    city: r.city,
    area: r.area,
    employment_type: r.employment_type,
    workplace: r.workplace,
    schedule: presentSchedule(r, { is_must: r.schedule_is_must }),
    salary: { min: r.salary_min, max: r.salary_max, basis: r.salary_basis, structure: r.salary_structure, show_in_ad: r.show_salary },
    confidential: r.confidential,
    track: r.track,
    shortlist_size: r.shortlist_size,
    requirements: r.requirements,
    screening_questions: r.screening_questions.map(({ options, ...q }) => (options === null ? q : { ...q, options })),
    published_at: r.published_at,
    counts: r.counts,
    review: r.review,
  };
}
export type Job = ReturnType<typeof presentJob>;

/** What an edit can change, in one canonical form: two equal keys mean the edit changed nothing. */
export const contentKey = (j: Job): string =>
  JSON.stringify([
    j.category,
    j.job_title_id,
    j.title,
    j.description,
    j.city,
    j.area,
    j.employment_type,
    j.workplace,
    j.schedule,
    j.salary,
    j.confidential,
    j.track,
    j.shortlist_size,
    j.requirements,
    j.screening_questions,
  ]);

/** Requirements and questions in the same key order presentJob gives, so equal content compares equal. */
interface Children {
  requirements: Array<{ kind: string; text: string; weight: number; is_uncertain: boolean }>;
  screening_questions: Array<{ qtype: string; prompt: string; required: boolean; options?: string[] | null }>;
}

export function childrenKey(j: Children): string {
  const requirements = j.requirements.map((r) => ({ kind: r.kind, text: r.text, weight: r.weight, is_uncertain: r.is_uncertain }));
  const questions = j.screening_questions.map(({ qtype, prompt, required, options }) =>
    options === undefined || options === null ? { qtype, prompt, required } : { qtype, prompt, required, options },
  );
  return JSON.stringify([requirements, questions]);
}

/** Applications that reached the company (any status but draft). */
export const submittedCount = (j: Job): number => Object.values(j.counts).reduce((n, v) => n + v, 0);

/** An item of the admin review queue, with the flags a reviewer should look at. The decision stays the admin's. */
export function presentReviewItem(row: ReviewQueueRow) {
  const { must_count, start_time, end_time, weekly_hours, work_days, salary_min, salary_max, salary_basis, show_salary, ...r } = row;
  return {
    ...r,
    schedule: { work_days, start_time, end_time, weekly_hours },
    salary: { min: salary_min, max: salary_max, basis: salary_basis, show_in_ad: show_salary },
    flags: [
      ...(start_time === null ? ['no_working_hours_times'] : []),
      ...(must_count === 0 ? ['no_must_requirements'] : []),
      ...(show_salary ? [] : ['salary_hidden_from_ad']),
      ...(r.company_status !== 'active' ? ['company_not_verified'] : []),
    ],
  };
}
