import { z } from 'zod';

const Slot = z
  .object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }) })
  .strict()
  .refine((s) => Date.parse(s.end) > Date.parse(s.start), { message: 'end must be after start', path: ['end'] });

export const ProposeInput = z
  .object({
    slots: z.array(Slot).min(1).max(6),
    location: z.string().trim().min(1).max(300),
    confirm_deadline: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
export type ProposeInput = z.infer<typeof ProposeInput>;

export const CancelInput = z.object({ reason: z.string().max(500).optional() }).strict();
export type CancelInput = z.infer<typeof CancelInput>;

export const AttendanceInput = z.object({ attended: z.boolean() }).strict();
export type AttendanceInput = z.infer<typeof AttendanceInput>;

export const LinkActionInput = z
  .object({
    action: z.enum(['choose_slot', 'confirm', 'request_reschedule', 'cancel']),
    slot_index: z.number().int().min(0).max(5).optional(),
    suggested_time: z.string().max(500).optional(),
    reason: z.string().max(500).optional(),
  })
  .strict();
export type LinkActionInput = z.infer<typeof LinkActionInput>;

export const AbsenceResponseInput = z
  .object({
    response: z.enum(['attended', 'company_changed', 'emergency', 'other']),
    note: z.string().max(500).optional(),
  })
  .strict();
export type AbsenceResponseInput = z.infer<typeof AbsenceResponseInput>;
