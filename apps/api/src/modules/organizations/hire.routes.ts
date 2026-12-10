import { z } from 'zod';
import { BaseRepository } from '../../db/base-repository.js';
import { withSession } from '../../db/session.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { Router } from '../../types.js';
import { AuditLog } from '../platform/index.js';

const RESULTS = ['pending', 'not_retained', 'retained_successful', 'retained_not_successful', 'not_measurable'] as const;

const ResultsQuery = z.object({ result: z.enum(RESULTS).optional() }).strict();

const OutcomeInput = z
  .object({
    still_employed: z.boolean(),
    passed_probation: z.enum(['yes', 'no', 'no_probation']).optional(),
    met_targets: z.enum(['yes', 'partially', 'no', 'no_targets']).optional(),
    left_by: z.enum(['employee', 'company']).optional(),
    leave_reason: z.enum(['better_offer', 'schedule_location', 'performance', 'personal', 'unknown', 'other']).optional(),
    quality_ratings: z.record(z.string().regex(/^[a-z_]{1,40}$/), z.number().int().min(1).max(5)).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((v) => v.still_employed || v.left_by !== undefined, { message: 'say who ended the work', path: ['left_by'] });

/** The 90-day checks. Row-level security keeps every query to the caller's company (a department manager to their jobs). */
class HireRepository extends BaseRepository {
  /** The result comes from app.hire_result through the view: nothing else may decide what "successful" means. */
  results(): Promise<{ decision_id: string; due_at: string; result: string }[]> {
    return this.many(
      `SELECT decision_id, to_char(due_at, 'YYYY-MM-DD') AS due_at, result::text AS result
         FROM app.hire_outcome_results ORDER BY due_at, decision_id LIMIT 500`,
    );
  }

  /** The whole answer replaces the earlier one, so fields that no longer apply are cleared. */
  async submit(decisionId: string, i: z.infer<typeof OutcomeInput>): Promise<{ id: string }> {
    const left = !i.still_employed;
    return this.one<{ id: string }>(
      `UPDATE app.hire_outcomes
          SET still_employed = $2, passed_probation = $3, met_targets = $4, left_by = $5, leave_reason = $6::app.leave_reason,
              quality_ratings = $7::jsonb, note = $8, submitted_at = now(), submitted_by = app.current_user_id()
        WHERE decision_id = $1
        RETURNING id`,
      [
        decisionId,
        i.still_employed,
        left ? null : (i.passed_probation ?? null),
        left ? null : (i.met_targets ?? null),
        left ? i.left_by : null,
        left ? (i.leave_reason ?? null) : null,
        i.quality_ratings ? JSON.stringify(i.quality_ratings) : null,
        i.note || null,
      ],
    );
  }
}

/** GET /v1/company/hire-results and PUT /v1/company/hire-outcomes/{decision id}. */
export function registerHireRoutes(app: Router, { db }: ModuleDeps): void {
  app.get('/company/hire-results', async (c) => {
    const claims = requireActor(c, 'staff');
    const { result } = readQuery(c, ResultsQuery);
    const all = await withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require('company_owner', 'recruiter');
      return new HireRepository(tx).results();
    });
    const counts: Record<string, number> = {};
    for (const r of all) counts[r.result] = (counts[r.result] ?? 0) + 1;
    return c.json({ items: result ? all.filter((r) => r.result === result) : all, counts });
  });

  app.put('/company/hire-outcomes/:id', async (c) => {
    const claims = requireActor(c, 'staff');
    const decisionId = idParam(c);
    const body = await readBody(c, OutcomeInput);
    await withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require('company_owner', 'recruiter', 'dept_manager');
      const { id } = await new HireRepository(tx).submit(decisionId, body);
      await new AuditLog(tx).staffAction('hire_outcome.submit', 'hire_outcome', id);
    });
    return c.json({ decision_id: decisionId });
  });
}
