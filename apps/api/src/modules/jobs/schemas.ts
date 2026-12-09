import { z } from 'zod';
import { CATEGORIES, clockTime, EMPLOYMENT_TYPES, line, WORKPLACES } from '../../shared/schemas.js';

export const JOB_STATUSES = [
  'draft',
  'pending_review',
  'salary_exception_pending',
  'published',
  'paused',
  'hidden',
  'closed',
  'expired',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
/** Statuses in which the company may still edit a job (migration 018). */
export const EDITABLE_STATUSES: readonly string[] = ['draft', 'pending_review', 'published', 'paused'];

const Schedule = z
  .object({
    work_days: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .refine((d) => new Set(d).size === d.length, 'repeated day'),
    start_time: clockTime.optional(),
    end_time: clockTime.optional(),
    shift: z.enum(['none', 'morning_evening', 'rotating']).default('none'),
    weekly_hours: z.number().positive().max(84),
    is_must: z.boolean().default(false),
  })
  .refine((s) => (s.start_time === undefined) === (s.end_time === undefined), 'start_time and end_time go together');

const Salary = z
  .object({
    min: z.number().positive().max(10_000_000),
    max: z.number().positive().max(10_000_000),
    basis: z.enum(['net', 'gross']),
    structure: z.enum(['fixed', 'fixed_plus_commission']).default('fixed'),
    show_in_ad: z.boolean().default(false),
  })
  .refine((s) => s.max >= s.min, 'max below min');

// is_uncertain (C6): the company cannot check it from a CV, so candidates confirm it with a required yes/no when they apply.
const Requirement = z.object({
  kind: z.enum(['must', 'nice']),
  text: line(300),
  weight: z.number().positive().max(10).default(1),
  is_uncertain: z.boolean().default(false),
});
const Question = z
  .object({
    qtype: z.enum(['yes_no', 'choice', 'text']),
    prompt: line(300),
    options: z.array(line(100)).max(10).optional(),
    required: z.boolean().default(false),
  })
  .refine(
    (q) => (q.qtype === 'choice' ? (q.options?.length ?? 0) >= 2 : q.options === undefined),
    'a choice question needs 2 to 10 options; others none',
  );

/** JobInput in specs/openapi/openapi.yaml. Unknown fields are dropped, so a client may send back a Job it read. */
export const JobInput = z.object({
  category: z.enum(CATEGORIES),
  job_title_id: z.string().uuid().nullable().optional(),
  title: line(120),
  description: line(5000),
  city: line(100),
  area: line(100).nullable().optional(),
  employment_type: z.enum(EMPLOYMENT_TYPES),
  workplace: z.enum(WORKPLACES),
  schedule: Schedule,
  salary: Salary,
  confidential: z.boolean().default(false),
  track: z.enum(['standard', 'pilot']).default('standard'),
  shortlist_size: z.number().int().min(1).max(50).default(5),
  requirements: z
    .array(Requirement)
    .max(20)
    .refine((r) => r.filter((x) => x.kind === 'must').length <= 5, 'at most 5 must-have requirements'),
  screening_questions: z.array(Question).max(10).default([]),
});
export type JobInput = z.infer<typeof JobInput>;

export const CompanyJobsQuery = z.object({ status: z.enum(JOB_STATUSES).optional() });

export const ReviewBody = z.object({
  decision: z.enum(['publish', 'return_to_company']),
  reason_code: z.string().trim().min(1).max(60).optional(),
  note: z.string().trim().max(1000).optional(),
});
export type ReviewBody = z.infer<typeof ReviewBody>;

const searchText = z.string().trim().min(1).max(100);
export const PublicJobsQuery = z.object({
  q: searchText.optional(),
  category: z.enum(CATEGORIES).optional(),
  city: searchText.optional(),
  employment_type: z.enum(EMPLOYMENT_TYPES).optional(),
  workplace: z.enum(WORKPLACES).optional(),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PublicJobsQuery = z.infer<typeof PublicJobsQuery>;
