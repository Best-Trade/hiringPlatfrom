import { z } from 'zod';
import { line } from '../../shared/schemas.js';

/** updateMyProfile: only the fields given change. The phone changes only through OTP (never here). */
export const ProfileUpdate = z
  .object({
    full_name: line(120),
    city: line(80),
    area: line(80),
    job_search_status: z.enum(['immediate', 'open_to_offers', 'not_looking']),
    email: z.string().trim().toLowerCase().email().max(254),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'nothing to update' });
export type ProfileUpdate = z.infer<typeof ProfileUpdate>;

/** confirmOrCorrectFact. A correction carries the new value. */
export const FactAction = z
  .object({
    action: z.enum(['confirm', 'correct', 'delete']),
    value: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((v) => v.action !== 'correct' || (v.value !== undefined && JSON.stringify(v.value).length <= 4000), {
    message: 'a correction needs a value',
    path: ['value'],
  });
export type FactAction = z.infer<typeof FactAction>;
