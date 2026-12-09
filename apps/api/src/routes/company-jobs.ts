import { z } from 'zod';
import { withSession, type Db, type Tx } from '../db/session.js';
import { forbidden, HttpError } from '../errors.js';
import type { Ctx, Router } from '../types.js';
import { claimsOf } from './claims.js';

// Phase 3, batch 1 (docs/phase-3/BATCH-1-JOBS.md): the company's own jobs.
// The company always comes from the token (app.current_company() in SQL); row-level security keeps every query inside it and
// keeps a department manager inside the jobs assigned to them. Status changes follow migration 018: the company writes drafts and
// sends them to review, an admin publishes (routes/admin-jobs.ts), and app.close_job closes.

export const CATEGORIES = ['social_media', 'content', 'design', 'performance_marketing', 'ai_automation', 'marketing', 'admin_secretarial', 'office_management', 'human_resources', 'accounting', 'sales', 'customer_service'] as const;
const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'freelance', 'internship'] as const;
const WORKPLACES = ['onsite', 'remote', 'hybrid'] as const;
const JOB_STATUSES = ['draft', 'pending_review', 'salary_exception_pending', 'published', 'paused', 'hidden', 'closed', 'expired'] as const;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const line = (max: number) => z.string().trim().min(1).max(max);

const Schedule = z
  .object({
    work_days: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine((d) => new Set(d).size === d.length, 'repeated day'),
    start_time: time.optional(),
    end_time: time.optional(),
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
const Requirement = z.object({ kind: z.enum(['must', 'nice']), text: line(300), weight: z.number().positive().max(10).default(1), is_uncertain: z.boolean().default(false) });
const Question = z
  .object({
    qtype: z.enum(['yes_no', 'choice', 'text']),
    prompt: line(300),
    options: z.array(line(100)).max(10).optional(),
    required: z.boolean().default(false),
  })
  .refine((q) => (q.qtype === 'choice' ? (q.options?.length ?? 0) >= 2 : q.options === undefined), 'a choice question needs 2 to 10 options; others none');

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
type JobInput = z.infer<typeof JobInput>;

const Id = z.string().uuid();
const ListQuery = z.object({ status: z.enum(JOB_STATUSES).optional() });

const notFound = () => new HttpError(404, 'not_found', 'مش موجود.');

interface JobRow {
  id: string; slug: string; status: string; category: string; job_title_id: string | null; title: string; description: string;
  city: string; area: string | null; employment_type: string; workplace: string; work_days: number[]; start_time: string | null;
  end_time: string | null; shift: string; weekly_hours: number | null; schedule_is_must: boolean; salary_min: number | null;
  salary_max: number | null; salary_basis: string | null; salary_structure: string; show_salary: boolean; confidential: boolean;
  track: string; shortlist_size: number; published_at: Date | string | null;
  requirements: Array<{ kind: string; text: string; weight: number; is_uncertain: boolean }>;
  screening_questions: Array<{ qtype: string; prompt: string; options: string[] | null; required: boolean }>;
  counts: Record<string, number>;
  review: { decision: string; reason_code: string | null; note: string | null; decided_at: string } | null;
}

// One statement for one job or a list: $1 = a job id or null, $2 = a status or null. Row-level security decides what is visible.
const JOB_SELECT = `
  SELECT j.id, j.slug, j.status::text AS status, j.category::text AS category, j.job_title_id, j.title, j.description, j.city, j.area,
         j.employment_type::text AS employment_type, j.workplace::text AS workplace, j.work_days::int[] AS work_days,
         to_char(j.start_time, 'HH24:MI') AS start_time, to_char(j.end_time, 'HH24:MI') AS end_time, j.shift::text AS shift,
         j.weekly_hours::float8 AS weekly_hours, j.schedule_is_must, j.salary_min::float8 AS salary_min, j.salary_max::float8 AS salary_max,
         j.salary_basis::text AS salary_basis, j.salary_structure::text AS salary_structure, j.show_salary, j.confidential,
         j.track::text AS track, j.shortlist_size::int AS shortlist_size, j.published_at,
         (SELECT coalesce(json_agg(json_build_object('kind', r.kind, 'text', r.text, 'weight', r.weight::float8, 'is_uncertain', r.is_uncertain) ORDER BY r.position, r.id), '[]'::json)
            FROM app.job_requirements r WHERE r.job_id = j.id) AS requirements,
         (SELECT coalesce(json_agg(json_build_object('qtype', q.qtype, 'prompt', q.prompt, 'options', q.options, 'required', q.required)
                                   ORDER BY q.position, q.id), '[]'::json)
            FROM app.screening_questions q WHERE q.job_id = j.id AND q.stage = 'application') AS screening_questions,
         (SELECT coalesce(json_object_agg(x.s, x.n), '{}'::json)
            FROM (SELECT a.status::text AS s, count(*)::int AS n FROM app.applications a
                   WHERE a.job_id = j.id AND a.status <> 'draft' GROUP BY a.status) x) AS counts,
         (SELECT json_build_object('decision', v.decision, 'reason_code', v.reason_code, 'note', v.note, 'decided_at', v.created_at)
            FROM app.job_reviews v WHERE v.job_id = j.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS review
    FROM app.jobs j
   WHERE ($1::uuid IS NULL OR j.id = $1::uuid) AND ($2::text IS NULL OR j.status::text = $2)
   ORDER BY j.created_at DESC, j.id DESC`;

/** The Job schema of the spec. */
export function toJob(r: JobRow) {
  const schedule: Record<string, unknown> = { work_days: r.work_days, shift: r.shift, is_must: r.schedule_is_must };
  if (r.start_time && r.end_time) { schedule.start_time = r.start_time; schedule.end_time = r.end_time; }
  if (r.weekly_hours !== null) schedule.weekly_hours = r.weekly_hours;
  return {
    id: r.id, slug: r.slug, status: r.status, category: r.category, job_title_id: r.job_title_id, title: r.title,
    description: r.description, city: r.city, area: r.area, employment_type: r.employment_type, workplace: r.workplace, schedule,
    salary: { min: r.salary_min, max: r.salary_max, basis: r.salary_basis, structure: r.salary_structure, show_in_ad: r.show_salary },
    confidential: r.confidential, track: r.track, shortlist_size: r.shortlist_size,
    requirements: r.requirements,
    screening_questions: r.screening_questions.map(({ options, ...q }) => (options === null ? q : { ...q, options })),
    published_at: r.published_at, counts: r.counts, review: r.review,
  };
}

async function readJobs(tx: Tx, id: string | null, status: string | null) {
  return (await tx.query<JobRow>(JOB_SELECT, [id, status])).rows.map(toJob);
}
async function readJob(tx: Tx, id: string) {
  const job = (await readJobs(tx, id, null))[0];
  if (!job) throw notFound();
  return job;
}

/** What an edit can change, in one canonical form: two equal keys mean the edit changed nothing. */
const contentKey = (j: ReturnType<typeof toJob>) =>
  JSON.stringify([j.category, j.job_title_id, j.title, j.description, j.city, j.area, j.employment_type, j.workplace, j.schedule,
    j.salary, j.confidential, j.track, j.shortlist_size, j.requirements, j.screening_questions]);

/** Owner or recruiter of the company in the token (the role is read from the database, never from the token). */
async function requireWriter(tx: Tx): Promise<void> {
  const role = (await tx.query<{ r: string | null }>('SELECT app.current_staff_role()::text AS r')).rows[0]?.r;
  if (role !== 'company_owner' && role !== 'recruiter') throw forbidden();
}

function staffOnly(c: Ctx) {
  const claims = claimsOf(c);
  if (claims.actor_kind !== 'staff') throw forbidden();
  return claims;
}

function jobParams(j: JobInput): unknown[] {
  return [
    j.category, j.job_title_id ?? null, j.title, j.description, j.city, j.area ?? null, j.employment_type, j.workplace,
    j.schedule.work_days, j.schedule.start_time ?? null, j.schedule.end_time ?? null, j.schedule.shift, j.schedule.weekly_hours,
    j.schedule.is_must, j.salary.min, j.salary.max, j.salary.basis, j.salary.structure, j.salary.show_in_ad, j.confidential, j.track,
    j.shortlist_size,
  ];
}

async function writeChildren(tx: Tx, jobId: string, j: JobInput): Promise<void> {
  await tx.query('DELETE FROM app.job_requirements WHERE job_id = $1', [jobId]);
  await tx.query(`DELETE FROM app.screening_questions WHERE job_id = $1 AND stage = 'application'`, [jobId]);
  await tx.query(
    `INSERT INTO app.job_requirements(job_id, company_id, kind, text, weight, is_uncertain, position)
     SELECT $1, app.current_company(), (r->>'kind')::app.requirement_kind, r->>'text', (r->>'weight')::numeric, (r->>'is_uncertain')::boolean,
            (t.ord - 1)::smallint
       FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(r, ord)`,
    [jobId, JSON.stringify(j.requirements)],
  );
  await tx.query(
    `INSERT INTO app.screening_questions(job_id, company_id, stage, qtype, prompt, options, required, position)
     SELECT $1, app.current_company(), 'application', q->>'qtype', q->>'prompt', q->'options', (q->>'required')::boolean, (t.ord - 1)::smallint
       FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(q, ord)`,
    [jobId, JSON.stringify(j.screening_questions)],
  );
}

async function audit(tx: Tx, action: string, jobId: string, after: Record<string, unknown> | null = null): Promise<void> {
  await tx.query(
    `INSERT INTO app.audit_log(actor_kind, actor_id, company_id, action, entity_type, entity_id, after)
     VALUES ('staff', app.current_user_id(), app.current_company(), $1, 'job', $2, $3::jsonb)`,
    [action, jobId, after === null ? null : JSON.stringify(after)],
  );
}

/** A stable link for the job: never derived from the title, so it never changes when the title does. */
const newSlug = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return 'j-' + Array.from(bytes, (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
};

export function registerCompanyJobRoutes(app: Router, db: Db): void {
  app.get('/company/jobs', async (c) => {
    const claims = staffOnly(c);
    const q = ListQuery.parse(c.req.query());
    return c.json(await withSession(db, claims, (tx) => readJobs(tx, null, q.status ?? null)));
  });

  app.get('/company/jobs/:id', async (c) => {
    const claims = staffOnly(c);
    const id = Id.safeParse(c.req.param('id'));
    if (!id.success) throw notFound();
    return c.json(await withSession(db, claims, (tx) => readJob(tx, id.data)));
  });

  app.post('/company/jobs', async (c) => {
    const claims = staffOnly(c);
    const input = JobInput.parse(await c.req.json());
    const job = await withSession(db, claims, async (tx) => {
      await requireWriter(tx);
      const id = (
        await tx.query<{ id: string }>(
          `INSERT INTO app.jobs(company_id, slug, category, job_title_id, title, description, city, area, employment_type, workplace,
                                work_days, start_time, end_time, shift, weekly_hours, schedule_is_must, salary_min, salary_max,
                                salary_basis, salary_structure, show_salary, confidential, track, shortlist_size, status, created_by)
           VALUES (app.current_company(), $23, $1::app.job_category, $2, $3, $4, $5, $6, $7::app.employment_type, $8::app.workplace_type,
                   $9::smallint[], $10::time, $11::time, $12::app.shift_type, $13, $14, $15, $16, $17::app.salary_basis,
                   $18::app.salary_structure, $19, $20, $21::app.job_track, $22, 'draft', app.current_user_id())
           RETURNING id`,
          [...jobParams(input), newSlug()],
        )
      ).rows[0]!.id;
      await writeChildren(tx, id, input);
      await audit(tx, 'job.create', id);
      return readJob(tx, id);
    });
    return c.json(job, 201);
  });

  app.patch('/company/jobs/:id', async (c) => {
    const claims = staffOnly(c);
    const id = Id.safeParse(c.req.param('id'));
    if (!id.success) throw notFound();
    const input = JobInput.parse(await c.req.json());
    return c.json(
      await withSession(db, claims, async (tx) => {
        await requireWriter(tx);
        const lock = (await tx.query<{ status: string }>('SELECT status::text AS status FROM app.jobs WHERE id = $1 FOR UPDATE', [id.data])).rows[0];
        if (!lock) throw notFound();
        if (!['draft', 'pending_review', 'published', 'paused'].includes(lock.status)) {
          throw new HttpError(409, 'job_not_editable', 'الوظيفة دي مينفعش تتعدل في حالتها دي.');
        }
        const before = await readJob(tx, id.data);
        const submitted = Object.entries(before.counts).reduce((n, [, v]) => n + v, 0);
        const children = (j: { requirements: unknown; screening_questions: unknown }) => JSON.stringify([j.requirements, j.screening_questions]);
        // The same key order toJob gives, so equal content compares equal.
        const next = {
          requirements: input.requirements.map((r) => ({ kind: r.kind, text: r.text, weight: r.weight, is_uncertain: r.is_uncertain })),
          screening_questions: input.screening_questions.map(({ qtype, prompt, required, options }) =>
            options === undefined ? { qtype, prompt, required } : { qtype, prompt, required, options },
          ),
        };
        const childrenChanged = children(before) !== children(next);
        // Candidates already answered these questions and were checked against these requirements: that record is kept.
        if (childrenChanged && submitted > 0) {
          throw new HttpError(409, 'job_requirements_locked', 'فيه متقدمين خلاص، فالشروط والأسئلة مابقتش تتغير. اقفل الوظيفة واعمل واحدة جديدة.');
        }
        await tx.query(
          `UPDATE app.jobs SET category = $2::app.job_category, job_title_id = $3, title = $4, description = $5, city = $6, area = $7,
                  employment_type = $8::app.employment_type, workplace = $9::app.workplace_type, work_days = $10::smallint[],
                  start_time = $11::time, end_time = $12::time, shift = $13::app.shift_type, weekly_hours = $14, schedule_is_must = $15,
                  salary_min = $16, salary_max = $17, salary_basis = $18::app.salary_basis, salary_structure = $19::app.salary_structure,
                  show_salary = $20, confidential = $21, track = $22::app.job_track, shortlist_size = $23
            WHERE id = $1`,
          [id.data, ...jobParams(input)],
        );
        if (childrenChanged) await writeChildren(tx, id.data, input);
        let after = await readJob(tx, id.data);
        const changed = contentKey(before) !== contentKey(after);
        // A live job whose content changed is checked again by an admin before candidates see it (OpenAPI updateJob).
        if (changed && (lock.status === 'published' || lock.status === 'paused')) {
          await tx.query(`UPDATE app.jobs SET status = 'pending_review' WHERE id = $1`, [id.data]);
          after = await readJob(tx, id.data);
        }
        if (changed) await audit(tx, 'job.update', id.data, { status: after.status });
        return after;
      }),
    );
  });

  app.post('/company/jobs/:id/submit-for-review', async (c) => {
    const claims = staffOnly(c);
    const id = Id.safeParse(c.req.param('id'));
    if (!id.success) throw notFound();
    return c.json(
      await withSession(db, claims, async (tx) => {
        await requireWriter(tx);
        const j = (
          await tx.query<{ status: string; salary_at_interview: boolean }>(
            'SELECT status::text AS status, salary_at_interview FROM app.jobs WHERE id = $1 FOR UPDATE',
            [id.data],
          )
        ).rows[0];
        if (!j) throw notFound();
        if (j.status !== 'draft') throw new HttpError(409, 'job_not_draft', 'الوظيفة لازم تكون مسودة عشان تتبعت للمراجعة.');
        if (j.salary_at_interview) throw new HttpError(409, 'salary_exception_required', 'المرتب «يتحدد في المقابلة» محتاج طلب استثناء الأول.');
        await tx.query(`UPDATE app.jobs SET status = 'pending_review' WHERE id = $1`, [id.data]);
        await audit(tx, 'job.submit', id.data);
        return readJob(tx, id.data);
      }),
    );
  });

  app.post('/company/jobs/:id/close', async (c) => {
    const claims = staffOnly(c);
    const id = Id.safeParse(c.req.param('id'));
    if (!id.success) throw notFound();
    return c.json(
      await withSession(db, claims, async (tx) => {
        await requireWriter(tx);
        // app.close_job checks the role and the company again, answers the open applications and writes the audit row.
        const n = (await tx.query<{ n: number }>('SELECT app.close_job($1) AS n', [id.data])).rows[0]!.n;
        return { ...(await readJob(tx, id.data)), applications_answered: n };
      }),
    );
  });
}
