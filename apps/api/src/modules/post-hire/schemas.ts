import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => z.string().trim().max(max).nullish();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const OfferInput = z
  .object({
    title: text(120),
    start_date: day,
    salary_amount: z.number().positive().max(10_000_000),
    salary_basis: z.enum(['net', 'gross']),
    commission_text: optional(500),
    schedule_text: text(300),
    probation_months: z.number().int().min(0).max(3),
    manager_staff_id: z.string().uuid().nullish(),
    benefits_text: optional(1000),
    targets_text: optional(1000),
  })
  .strict();
export type OfferInput = z.infer<typeof OfferInput>;

export const SendInput = z.object({ expiry_days: z.union([z.literal(3), z.literal(5), z.literal(7)]).default(3) }).strict();

export const OfferResponse = z
  .object({
    accept: z.boolean(),
    decline_reason: z.enum(['salary', 'schedule_location', 'other_offer', 'personal']).nullish(),
  })
  .strict();

export const EmployeesQuery = z
  .object({
    status: z.enum(['onboarding', 'probation', 'confirmed', 'ended', 'left']).optional(),
    source: z.enum(['platform', 'external']).optional(),
  })
  .strict();

export const ExternalEmployee = z
  .object({
    full_name: text(120),
    phone_e164: z
      .string()
      .regex(/^\+[1-9][0-9]{7,14}$/)
      .nullish(),
    job_title: text(120),
    manager_staff_id: z.string().uuid().nullish(),
    start_date: day,
    probation_months: z.number().int().min(0).max(3),
    targets_text: optional(1000),
  })
  .strict();
export type ExternalEmployee = z.infer<typeof ExternalEmployee>;

export const ItemInput = z
  .object({
    kind: z.enum(['document', 'task']),
    title: text(120),
    assignee: z.enum(['employee', 'company', 'manager']),
    sensitive: z.boolean().default(false),
    sort_order: z.number().int().min(0).max(1000).default(0),
  })
  .strict()
  .refine((v) => v.kind === 'task' || v.assignee === 'employee', { message: 'documents come from the employee', path: ['assignee'] })
  .refine((v) => v.kind === 'document' || !v.sensitive, { message: 'only a document can be sensitive', path: ['sensitive'] });
export type ItemInput = z.infer<typeof ItemInput>;
export const TemplateInput = z.array(ItemInput).max(30);

export const ItemUpdate = z
  .object({ status: z.enum(['accepted', 'rejected', 'done', 'pending']), reject_note: z.string().trim().max(500).optional() })
  .strict();

export const ReviewInput = z
  .object({ rating: z.enum(['on_track', 'partial', 'off_track']), note: z.string().trim().max(1000).optional() })
  .strict();

export const DecisionInput = z
  .object({
    outcome: z.enum(['confirm', 'end']),
    end_reason: z.enum(['performance', 'attendance', 'team_fit', 'employee_left', 'other']).nullish(),
    targets_met: z.enum(['yes', 'partially', 'no', 'no_targets']),
    note: z.string().trim().max(1000).nullish(),
  })
  .strict();
export type DecisionInput = z.infer<typeof DecisionInput>;
