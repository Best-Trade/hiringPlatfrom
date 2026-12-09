import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Id } from '../../shared/schemas.js';

/** DR-15, decided by the owner on 2026-12-09: at most 5 applications in one call. */
export const MAX_BATCH_ITEMS = 5;

export const ApplyItem = z.object({
  job_id: Id,
  idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  consent: z.object({ text_version: z.string().min(1).max(50), policy_version: z.string().min(1).max(50) }),
  // the answer's type is checked by the database against the question, so a wrong type fails this item alone
  answers: z
    .array(z.object({ question_id: Id, answer: z.unknown().refine((v) => v !== undefined, 'answer required') }))
    .max(20)
    .default([]),
  requirement_answers: z
    .array(z.object({ requirement_id: Id, answer: z.boolean() }))
    .max(20)
    .default([]),
  method: z.literal('cv').default('cv'),
  tracking: z
    .object({
      application_source: z
        .string()
        .regex(/^[a-z0-9_]{1,50}$/)
        .optional(),
    })
    .passthrough()
    .optional(),
});
export type ApplyItem = z.infer<typeof ApplyItem>;

export const BatchBody = z.object({ items: z.array(ApplyItem).min(1).max(MAX_BATCH_ITEMS) });

const byFirst = (a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0]));

/** The hash of what the item asks for, in one canonical form. Tracking is left out: the same item from another link is the same item. */
export function itemHash(i: ApplyItem): string {
  const answers = i.answers.map((a) => [a.question_id, a.answer]).sort(byFirst);
  const reqs = i.requirement_answers.map((a) => [a.requirement_id, a.answer]).sort(byFirst);
  const canonical = JSON.stringify([i.job_id, i.consent.text_version, i.consent.policy_version, answers, reqs, i.method]);
  return createHash('sha256').update(canonical).digest('hex');
}

/** listJobApplications. Scores come from rule-based matching (cron task refresh_matches); rows not scored yet sort last in match and coverage order. */
export const ApplicantsQuery = z.object({
  status: z
    .enum([
      'submitted',
      'voice_requested',
      'under_review',
      'shortlisted',
      'interview_scheduled',
      'offer',
      'hired',
      'offer_declined',
      'rejected',
      'withdrawn',
      'job_closed',
    ])
    .optional(),
  view: z.enum(['ranked', 'insufficient_evidence', 'needs_review', 'all']).default('all'),
  sort: z.enum(['match', 'coverage', 'newest']).default('newest'),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ApplicantsQuery = z.infer<typeof ApplicantsQuery>;

/** changeApplicationStage. Offers, hires and interviews have their own operations. */
export const StageInput = z.object({
  to_status: z.enum(['under_review', 'shortlisted', 'rejected']),
  reason_code: z
    .string()
    .regex(/^[a-z_]{3,40}$/)
    .optional(),
  note: z.string().trim().max(1000).optional(),
});
export type StageInput = z.infer<typeof StageInput>;

/** recordDecision: the final decision. Hiring needs the start date; a rejection needs a reason from the list. */
export const DecisionInput = z.object({
  decision: z.enum(['hired', 'rejected', 'offer_declined']),
  reason_code: z
    .string()
    .regex(/^[a-z_]{3,40}$/)
    .optional(),
  start_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  targets_agreed: z.string().trim().max(1000).optional(),
});
export type DecisionInput = z.infer<typeof DecisionInput>;

/** bulkChangeStage: 1 to 100 distinct applications, the same move and reason for all (docs/phase-3/BATCH-5-BULK-MOVES.md). */
export const BulkStageInput = StageInput.extend({
  application_ids: z
    .array(z.string().uuid())
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'application_ids must not repeat' }),
}).strict();
export type BulkStageInput = z.infer<typeof BulkStageInput>;
