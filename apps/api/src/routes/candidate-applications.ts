import { createHash } from 'node:crypto';
import { z } from 'zod';
import { withSession, type Db, type Tx } from '../db/session.js';
import { forbidden, HttpError, problem } from '../errors.js';
import type { Claims } from '../auth/jwt.js';
import type { Ctx, Logger, Router } from '../types.js';
import { claimsOf } from './claims.js';

// Phase 3, batch 2 (docs/phase-3/BATCH-2-APPLY.md): a candidate applies to one job or up to 5 at once (C9, DR-15).
// The candidate always comes from the token (app.current_candidate() in SQL). Every item goes through app.apply_to_job
// (migration 019), which checks that item's answers against that job only and then runs app.submit_application (013/014):
// idempotency per candidate, the weekly quota under a per-candidate lock, and the consent versions stored on the application.

const MAX_ITEMS = 5; // DR-15, decided by the owner on 2026-12-09
const WITHDRAWABLE = ['submitted', 'voice_requested', 'under_review', 'shortlisted', 'interview_scheduled', 'offer'];
const STATUS_AR: Record<string, string> = {
  draft: 'مسودة',
  submitted: 'اتبعت',
  voice_requested: 'مطلوب مقابلة صوتية',
  under_review: 'بيتراجع',
  shortlisted: 'في القايمة المختصرة',
  interview_scheduled: 'ميعاد مقابلة',
  offer: 'عرض شغل',
  hired: 'اتعيّنت',
  offer_declined: 'العرض اترفض',
  rejected: 'مش مناسب المرة دي',
  withdrawn: 'سحبت الطلب',
  job_closed: 'الوظيفة اتقفلت',
};
const PURPOSE_AR: Record<string, string> = {
  application_processing: 'معالجة طلبات التقديم',
  voice_recording: 'تسجيل الصوت',
  company_talent_pool: 'بنك المواهب لشركة',
  job_alerts: 'تنبيهات الوظايف',
  telegram_channel: 'قناة تيليجرام',
  cross_company_sharing: 'المشاركة بين الشركات',
  hire_badge: 'شارة التعيين',
};
const CONSENT_PURPOSES = Object.keys(PURPOSE_AR) as [string, ...string[]];

const Id = z.string().uuid();
const ApplyItem = z.object({
  job_id: Id,
  idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  consent: z.object({ text_version: z.string().min(1).max(50), policy_version: z.string().min(1).max(50) }),
  // the answer's type is checked by the database against the question, so a wrong type fails this item alone
  answers: z.array(z.object({ question_id: Id, answer: z.unknown().refine((v) => v !== undefined, 'answer required') })).max(20).default([]),
  requirement_answers: z.array(z.object({ requirement_id: Id, answer: z.boolean() })).max(20).default([]),
  method: z.literal('cv').default('cv'),
  tracking: z.object({ application_source: z.string().regex(/^[a-z0-9_]{1,50}$/).optional() }).passthrough().optional(),
});
type ApplyItem = z.infer<typeof ApplyItem>;
const BatchBody = z.object({ items: z.array(ApplyItem).min(1).max(MAX_ITEMS) });
const ConsentBody = z.object({
  purpose: z.enum(CONSENT_PURPOSES),
  text_version: z.string().min(1).max(50),
  company_id: Id.optional(),
  job_id: Id.optional(),
});

interface ItemResult {
  job_id: string; idempotency_key: string; outcome: string; application_id: string | null; replayed: boolean; reason: string | null;
  problem_ids?: string[];
}

/** The hash of what the item asks for, in one canonical form. Tracking is left out: the same item from another link is the same item. */
export function itemHash(i: ApplyItem): string {
  const answers = [...i.answers].map((a) => [a.question_id, a.answer]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const reqs = [...i.requirement_answers].map((a) => [a.requirement_id, a.answer]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const canonical = JSON.stringify([i.job_id, i.consent.text_version, i.consent.policy_version, answers, reqs, i.method]);
  return createHash('sha256').update(canonical).digest('hex');
}

function candidateOnly(c: Ctx): Claims {
  const claims = claimsOf(c);
  if (claims.actor_kind !== 'candidate') throw forbidden();
  return claims;
}

async function readJson(c: Ctx): Promise<unknown> {
  try { return await c.req.json(); }
  catch { throw new HttpError(400, 'bad_request', 'الطلب مش صح.'); }
}

async function applyItem(tx: Tx, item: ApplyItem): Promise<ItemResult> {
  const r = (await tx.query<{ outcome: string; application_id: string | null; replayed: boolean; reason: string | null; problem_ids: string[] | null }>(
    `SELECT outcome, application_id, replayed, reason, problem_ids::text[] AS problem_ids
       FROM app.apply_to_job($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::app.apply_method, $9)`,
    [item.idempotency_key, itemHash(item), item.job_id, item.consent.text_version, item.consent.policy_version,
      JSON.stringify(item.answers), JSON.stringify(item.requirement_answers), item.method, item.tracking?.application_source ?? 'direct'],
  )).rows[0]!;
  const out: ItemResult = {
    job_id: item.job_id, idempotency_key: item.idempotency_key, outcome: r.outcome, application_id: r.application_id,
    replayed: r.replayed, reason: r.reason,
  };
  if (r.problem_ids) out.problem_ids = r.problem_ids;
  return out;
}

interface AppRow {
  application_id: string; status: string; submitted_at: Date | string | null; job_id: string; slug: string; category: string; title: string;
  description: string; city: string; area: string | null; employment_type: string; workplace: string; work_days: number[];
  start_time: string | null; end_time: string | null; shift: string; weekly_hours: number | null; salary_min: number | null;
  salary_max: number | null; salary_basis: string | null; company_name: string | null; industry: string | null;
  published_at: Date | string | null; expires_at: Date | string | null; avg_response_days: number | null;
}
const MY_APPS = `
  SELECT application_id, status::text AS status, submitted_at, job_id, slug, category::text AS category, title, description, city, area,
         employment_type::text AS employment_type, workplace::text AS workplace, work_days::int[] AS work_days,
         to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time, shift::text AS shift,
         weekly_hours::float8 AS weekly_hours, salary_min::float8 AS salary_min, salary_max::float8 AS salary_max,
         salary_basis::text AS salary_basis, company_name, industry, published_at, expires_at, avg_response_days::float8 AS avg_response_days
    FROM app.my_applications()
   WHERE ($1::uuid IS NULL OR application_id = $1::uuid)`;

/** The MyApplication schema of the spec. No score, percentage or company note (C1). */
function toMyApplication(r: AppRow) {
  const schedule: Record<string, unknown> = { work_days: r.work_days, shift: r.shift };
  if (r.start_time && r.end_time) { schedule.start_time = r.start_time; schedule.end_time = r.end_time; }
  if (r.weekly_hours !== null) schedule.weekly_hours = r.weekly_hours;
  return {
    id: r.application_id,
    job: {
      id: r.job_id, slug: r.slug, title: r.title, description: r.description, category: r.category, city: r.city, area: r.area,
      employment_type: r.employment_type, workplace: r.workplace, schedule,
      salary: r.salary_min === null ? null : { min: r.salary_min, max: r.salary_max, basis: r.salary_basis },
      company_name: r.company_name, industry: r.industry, published_at: r.published_at, expires_at: r.expires_at,
      typical_response_days: r.avg_response_days,
    },
    status: r.status,
    status_label_ar: STATUS_AR[r.status] ?? r.status,
    submitted_at: r.submitted_at,
    next_step: null,
    can_withdraw: WITHDRAWABLE.includes(r.status),
  };
}
async function readMyApplication(tx: Tx, id: string) {
  const row = (await tx.query<AppRow>(MY_APPS, [id])).rows[0];
  if (!row) throw new HttpError(404, 'not_found', 'مش موجود.');
  return toMyApplication(row);
}

// What a failed single application answers (A13). Codes and messages are the ones the batch puts in `reason`.
const REJECTED_AR: Record<string, string> = {
  consent_required: 'لازم توافق على معالجة طلبات التقديم الأول.',
  consent_version_required: 'لازم توافق على نص الموافقة وسياسة الخصوصية الساريين.',
  consent_text_not_current: 'نص الموافقة اتحدّث. راجعه ووافق تاني.',
  policy_version_not_current: 'سياسة الخصوصية اتحدّثت. راجعها ووافق تاني.',
  answers_missing: 'فيه أسئلة إجبارية لسه ماجاوبتش عليها.',
  answers_invalid: 'فيه إجابات مش مظبوطة.',
};

export function registerCandidateApplicationRoutes(app: Router, db: Db, log: Logger): void {
  app.get('/me/jobs/:id/apply-form', async (c) => {
    const claims = candidateOnly(c);
    const id = Id.safeParse(c.req.param('id'));
    if (!id.success) throw new HttpError(404, 'not_found', 'مش موجود.');
    return c.json(await withSession(db, claims, async (tx) => (await tx.query<{ f: unknown }>('SELECT app.apply_form($1) AS f', [id.data])).rows[0]!.f));
  });

  app.get('/me/applications', async (c) => {
    const claims = candidateOnly(c);
    return c.json(await withSession(db, claims, async (tx) => (await tx.query<AppRow>(MY_APPS, [null])).rows.map(toMyApplication)));
  });

  app.post('/me/applications', async (c) => {
    const claims = candidateOnly(c);
    const item = ApplyItem.parse(await readJson(c));
    const r = await withSession(db, claims, async (tx) => {
      const res = await applyItem(tx, item);
      return { res, application: res.outcome === 'created' && res.application_id ? await readMyApplication(tx, res.application_id) : null };
    });
    const { res } = r;
    if (r.application) return c.json(r.application, res.replayed ? 200 : 201);
    if (res.outcome === 'duplicate') return problem(c, 409, 'already_applied', 'إنت قدّمت على الوظيفة دي قبل كده.');
    if (res.outcome === 'job_closed') return problem(c, 410, 'job_not_open', 'الوظيفة دي مش متاحة دلوقتي.');
    if (res.outcome === 'quota_exceeded') return problem(c, 429, 'weekly_application_limit_reached', 'خلّصت حصة التقديم لهذا الأسبوع. بتتجدد يوم السبت.');
    const code = res.reason ?? 'rejected';
    const body = { type: 'about:blank', title: code, status: 422, code, message_ar: REJECTED_AR[code] ?? 'الطلب اترفض.', problem_ids: res.problem_ids ?? [] };
    return c.newResponse(JSON.stringify(body), 422, { 'content-type': 'application/problem+json' });
  });

  app.post('/me/applications/batch', async (c) => {
    const claims = candidateOnly(c);
    const body = BatchBody.parse(await readJson(c));
    const results: ItemResult[] = [];
    // One transaction per item, in request order: a bad item never rolls back the others (MA-4), and the quota is taken in order (MA-6).
    for (const item of body.items) {
      try {
        results.push(await withSession(db, claims, (tx) => applyItem(tx, item)));
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) throw e; // the session itself is gone: nothing more for anyone
        const msg = e instanceof Error ? e.message : '';
        const reason = msg.startsWith('idempotency_key_reused') ? 'idempotency_key_reused' : 'internal_error';
        if (reason === 'internal_error') log.error('apply_item_failed', { error: e instanceof Error ? e.name : 'unknown' });
        results.push({ job_id: item.job_id, idempotency_key: item.idempotency_key, outcome: 'rejected', application_id: null, replayed: false, reason });
      }
    }
    const quota = await withSession(db, claims, async (tx) =>
      (await tx.query<{ used: number; weekly_limit: number; resets_at: Date | null }>('SELECT used, weekly_limit, resets_at FROM app.my_application_quota()')).rows[0]
      ?? { used: 0, weekly_limit: 0, resets_at: null });
    return c.json({ results, quota });
  });

  app.post('/me/applications/:id/withdraw', async (c) => {
    const claims = candidateOnly(c);
    const id = Id.safeParse(c.req.param('id'));
    if (!id.success) throw new HttpError(404, 'not_found', 'مش موجود.');
    return c.json(await withSession(db, claims, async (tx) => {
      await tx.query('SELECT app.withdraw_my_application($1)', [id.data]);
      return readMyApplication(tx, id.data);
    }));
  });

  app.get('/me/consents', async (c) => {
    const claims = candidateOnly(c);
    return c.json(await withSession(db, claims, async (tx) =>
      (await tx.query<{ purpose: string } & Record<string, unknown>>(
        `SELECT id, purpose::text AS purpose, text_version, company_id, job_id, granted_at, withdrawn_at FROM app.consents
          WHERE candidate_id = app.current_candidate() ORDER BY granted_at DESC, id DESC`)).rows
        .map((r) => ({ ...r, purpose_label_ar: PURPOSE_AR[r.purpose] ?? r.purpose }))));
  });

  app.post('/me/consents', async (c) => {
    const claims = candidateOnly(c);
    const body = ConsentBody.parse(await readJson(c));
    // Only the processing consent is needed to apply; the others come with their features (talent pool, alerts, voice).
    if (body.purpose !== 'application_processing') throw new HttpError(422, 'consent_purpose_not_available', 'الموافقة دي مش متاحة لسه.');
    const row = await withSession(db, claims, async (tx) => {
      const current = (await tx.query<{ v: string | null }>(`SELECT app.current_consent_version('application_processing') AS v`)).rows[0]?.v;
      if (!current || body.text_version !== current) throw new HttpError(422, 'consent_text_not_current', 'نص الموافقة اتحدّث. راجعه ووافق تاني.');
      // granting again while one is active returns the active one (one active consent per purpose and scope)
      const active = (await tx.query<{ purpose: string } & Record<string, unknown>>(
        `SELECT id, purpose::text AS purpose, text_version, company_id, job_id, granted_at, withdrawn_at FROM app.consents WHERE candidate_id = app.current_candidate() AND purpose = 'application_processing'
            AND company_id IS NULL AND job_id IS NULL AND withdrawn_at IS NULL`)).rows[0];
      if (active) return active;
      return (await tx.query<{ purpose: string } & Record<string, unknown>>(
        `INSERT INTO app.consents(candidate_id, purpose, text_version) VALUES (app.current_candidate(), 'application_processing', $1) RETURNING id, purpose::text AS purpose, text_version, company_id, job_id, granted_at, withdrawn_at`,
        [current])).rows[0]!;
    });
    return c.json({ ...row, purpose_label_ar: PURPOSE_AR[row.purpose] }, 201);
  });

  app.post('/me/consents/:id/withdraw', async (c) => {
    const claims = candidateOnly(c);
    const id = Id.safeParse(c.req.param('id'));
    if (!id.success) throw new HttpError(404, 'not_found', 'مش موجود.');
    const row = await withSession(db, claims, async (tx) => {
      const done = (await tx.query<{ purpose: string } & Record<string, unknown>>(
        `UPDATE app.consents SET withdrawn_at = now() WHERE id = $1 AND candidate_id = app.current_candidate() AND withdrawn_at IS NULL
         RETURNING id, purpose::text AS purpose, text_version, company_id, job_id, granted_at, withdrawn_at`, [id.data])).rows[0];
      if (done) return done;
      const exists = (await tx.query('SELECT 1 FROM app.consents WHERE id = $1 AND candidate_id = app.current_candidate()', [id.data])).rows.length > 0;
      if (exists) throw new HttpError(409, 'consent_already_withdrawn', 'الموافقة دي اتسحبت قبل كده.');
      throw new HttpError(404, 'not_found', 'مش موجود.');
    });
    return c.json({ ...row, purpose_label_ar: PURPOSE_AR[row.purpose] });
  });
}
