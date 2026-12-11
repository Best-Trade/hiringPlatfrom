import { z } from 'zod';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const category = z.string().regex(/^[a-z_]{2,40}$/);

export const InternshipInput = z
  .object({
    program_id: z.string().uuid().nullish(),
    category,
    title: text(3, 120),
    description: text(10, 3000),
    city: z.string().trim().max(80).nullish(),
    workplace: z.enum(['onsite', 'remote', 'hybrid']),
    hours_per_week: z.number().int().min(5).max(48),
    starts_on: day,
    weeks: z.number().int().min(4).max(12),
    seats: z.number().int().min(1).max(10).default(1),
    stipend_monthly: z.number().positive().max(1_000_000),
    stipend_basis: z.enum(['net', 'gross']).default('net'),
    stipend_method: z.enum(['bank_transfer', 'instapay', 'wallet', 'cash']),
    mentor_staff_id: z.string().uuid(),
    mentor_hours_per_week: z.number().min(1).max(40),
    mentor_background: text(20, 1000),
    entry_task: text(10, 1000),
    entry_task_minutes: z.number().int().min(10).max(90),
  })
  .strict();
export type InternshipInput = z.infer<typeof InternshipInput>;

export const LearningPlan = z
  .array(
    z
      .object({
        week_from: z.number().int().min(1).max(12),
        week_to: z.number().int().min(1).max(12),
        title: text(2, 120),
        deliverable: text(10, 300),
      })
      .strict()
      .refine((v) => v.week_to >= v.week_from, { message: 'ends before it starts', path: ['week_to'] }),
  )
  .min(3)
  .max(12);
export type LearningPlan = z.infer<typeof LearningPlan>;

export const PublishInput = z.object({ commitment: z.literal(true) }).strict();

export const PublicQuery = z.object({ program: z.string().max(80).optional(), category: category.optional() }).strict();

export const ProgramInput = z
  .object({
    slug: z.string().regex(/^[a-z0-9-]{3,60}$/),
    title: text(3, 120),
    category,
    starts_on: day,
    weeks: z.number().int().min(4).max(12),
    max_companies: z.number().int().min(1).max(20),
    max_interns: z.number().int().min(1).max(100),
    shared_session: z.string().trim().max(300).nullish(),
    status: z.enum(['draft', 'recruiting']).default('recruiting'),
  })
  .strict();
export type ProgramInput = z.infer<typeof ProgramInput>;
