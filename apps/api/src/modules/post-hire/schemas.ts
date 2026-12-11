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
