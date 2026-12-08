import { z } from 'zod';
import { withSession, type Db } from '../db/session.js';
import { forbidden, HttpError } from '../errors.js';
import type { Ctx, Router } from '../types.js';
import { claimsOf } from './claims.js';

// Phase 3, batch 1 (docs/phase-3/BATCH-1-JOBS.md): the admin's job review queue and decision.
// withSession already refuses an admin who is no longer active; app.review_job checks it again and applies the publish rules.

const Id = z.string().uuid();
const Review = z.object({
  decision: z.enum(['publish', 'return_to_company']),
  reason_code: z.string().trim().min(1).max(60).optional(),
  note: z.string().trim().max(1000).optional(),
});

interface QueueRow {
  id: string; slug: string; title: string; description: string; category: string; city: string; employment_type: string;
  workplace: string; work_days: number[]; start_time: string | null; end_time: string | null; weekly_hours: number | null;
  salary_min: number | null; salary_max: number | null; salary_basis: string | null; show_salary: boolean; confidential: boolean;
  company_id: string; company_name: string; company_status: string; company_verification: string; submitted_at: Date | string;
  must_count: number; requirements: Array<{ kind: string; text: string }>; times_returned: number;
}

function adminOnly(c: Ctx) {
  const claims = claimsOf(c);
  if (claims.actor_kind !== 'admin') throw forbidden();
  return claims;
}

export function registerAdminJobRoutes(app: Router, db: Db): void {
  app.get('/admin/jobs/review-queue', async (c) => {
    const claims = adminOnly(c);
    const rows = await withSession(db, claims, async (tx) =>
      (
        await tx.query<QueueRow>(
          `SELECT j.id, j.slug, j.title, j.description, j.category::text AS category, j.city, j.employment_type::text AS employment_type,
                  j.workplace::text AS workplace, j.work_days::int[] AS work_days, to_char(j.start_time, 'HH24:MI') AS start_time,
                  to_char(j.end_time, 'HH24:MI') AS end_time, j.weekly_hours::float8 AS weekly_hours, j.salary_min::float8 AS salary_min,
                  j.salary_max::float8 AS salary_max, j.salary_basis::text AS salary_basis, j.show_salary, j.confidential,
                  co.id AS company_id, co.name AS company_name, co.status::text AS company_status,
                  co.verification::text AS company_verification,
                  -- when it entered review: the last time a company action sent it there, else its last update
                  coalesce((SELECT max(a.at) FROM app.audit_log a
                             WHERE a.entity_type = 'job' AND a.entity_id = j.id AND a.action IN ('job.submit', 'job.update')), j.updated_at) AS submitted_at,
                  (SELECT count(*)::int FROM app.job_requirements r WHERE r.job_id = j.id AND r.kind = 'must') AS must_count,
                  (SELECT coalesce(json_agg(json_build_object('kind', r.kind, 'text', r.text) ORDER BY r.position, r.id), '[]'::json)
                     FROM app.job_requirements r WHERE r.job_id = j.id) AS requirements,
                  (SELECT count(*)::int FROM app.job_reviews v WHERE v.job_id = j.id AND v.decision = 'return_to_company') AS times_returned
             FROM app.jobs j JOIN app.companies co ON co.id = j.company_id
            WHERE j.status = 'pending_review'
            ORDER BY submitted_at, j.id`,
        )
      ).rows,
    );
    return c.json(
      rows.map(({ must_count, start_time, end_time, weekly_hours, work_days, salary_min, salary_max, salary_basis, show_salary, ...r }) => ({
        ...r,
        schedule: { work_days, start_time, end_time, weekly_hours },
        salary: { min: salary_min, max: salary_max, basis: salary_basis, show_in_ad: show_salary },
        // What a reviewer should look at; the decision stays the admin's.
        flags: [
          ...(start_time === null ? ['no_working_hours_times'] : []),
          ...(must_count === 0 ? ['no_must_requirements'] : []),
          ...(show_salary ? [] : ['salary_hidden_from_ad']),
          ...(r.company_status !== 'active' ? ['company_not_verified'] : []),
        ],
      })),
    );
  });

  app.post('/admin/jobs/:id/review', async (c) => {
    const claims = adminOnly(c);
    const id = Id.safeParse(c.req.param('id'));
    if (!id.success) throw new HttpError(404, 'not_found', 'مش موجود.');
    const body = Review.parse(await c.req.json());
    if (body.decision === 'return_to_company' && !body.reason_code) throw new HttpError(400, 'reason_required', 'لازم تكتب السبب.');
    return c.json(
      await withSession(db, claims, async (tx) => {
        await tx.query('SELECT app.review_job($1, $2, $3, $4)', [id.data, body.decision, body.reason_code ?? null, body.note ?? null]);
        return (
          await tx.query<{ id: string; status: string; published_at: Date | string | null }>(
            'SELECT id, status::text AS status, published_at FROM app.jobs WHERE id = $1',
            [id.data],
          )
        ).rows[0];
      }),
    );
  });
}
