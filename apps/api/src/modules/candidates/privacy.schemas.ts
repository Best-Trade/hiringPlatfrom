import { z } from 'zod';

/** createAppeal. transcription_error and evidence files come with the voice interview and file storage (refused for now). */
export const AppealInput = z
  .object({
    kind: z.enum(['data_correction', 'result_dispute', 'transcription_error', 'human_review']),
    application_id: z.string().uuid().optional(),
    target_fact_id: z.string().uuid().optional(),
    body: z.string().trim().min(10).max(2000),
    proposed_value: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AppealInput = z.infer<typeof AppealInput>;

export const AppealResolution = z
  .object({
    decision: z.enum(['accepted', 'rejected']),
    resolution_note: z.string().trim().min(10).max(2000),
    updated_fact: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AppealResolution = z.infer<typeof AppealResolution>;

export const AdminAppealsQuery = z.object({ overdue: z.enum(['true', 'false']).optional() }).strict();
