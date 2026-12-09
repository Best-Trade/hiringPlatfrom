import { z } from 'zod';

const PlanCode = z.string().regex(/^[a-z_]{2,40}$/);

export const TrialInput = z
  .object({
    plan: PlanCode.default('growth'),
    days: z.number().int().min(1).max(365).optional(),
    founding_partner: z.boolean().default(false),
  })
  .strict();
export type TrialInput = z.infer<typeof TrialInput>;

export const ManualPaymentInput = z
  .object({
    plan: PlanCode,
    amount_egp: z.number().min(0).max(1_000_000),
    provider_ref: z.string().trim().min(3).max(100),
    days: z.number().int().min(1).max(366).default(30),
  })
  .strict();
export type ManualPaymentInput = z.infer<typeof ManualPaymentInput>;
