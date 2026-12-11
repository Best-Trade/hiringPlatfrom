import { z } from 'zod';
import { withSession, type Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { idParam, readBody, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { StaffAccess, type StaffRole } from '../../shared/staff-access.js';
import type { Ctx, Router } from '../../types.js';
import {
  PlacementRepository,
  type ApplicationRow,
  type DeliverableRow,
  type PlacementRow,
  type StipendRow,
} from './placement.repository.js';

const Apply = z
  .object({
    internship_id: z.string().uuid(),
    motivation: z.string().trim().max(600).optional(),
    entry_task_answer: z.string().trim().max(4000).optional(),
  })
  .strict();
const Confirm = z.object({ received: z.boolean(), note: z.string().trim().max(500).optional() }).strict();
const NewDeliverable = z
  .object({
    title: z.string().trim().min(2).max(200),
    link: z
      .string()
      .trim()
      .max(500)
      .regex(/^https:\/\//, 'must be an https link'),
    outcome_id: z.string().uuid().nullish(),
    kind: z.enum(['training', 'commercial']).default('training'),
  })
  .strict();
const Decision = z
  .object({
    decision: z.enum(['shortlist', 'accept', 'reject']),
    reason_code: z
      .string()
      .regex(/^[a-z_]{3,40}$/)
      .optional(),
  })
  .strict();
const MentorReview = z.object({ rating: z.enum(['on_track', 'partial', 'off_track']), note: z.string().trim().min(10).max(1000) }).strict();
const DeliverableReview = z
  .object({ accepted: z.boolean(), feedback: z.string().trim().min(5).max(1000), portfolio_allowed: z.boolean().default(false) })
  .strict();
const Complete = z
  .object({
    outcome: z.enum(['job_offer', 'recommendation', 'completed_no_offer', 'ended_early']),
    recommendation: z.string().trim().min(30).max(2000).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

const iso = (v: Date | string | null) => (v === null ? null : new Date(v).toISOString());
/** Without the column used only to group rows under their placement. */
const ungrouped = <T extends { placement_id: string }>(row: T): Omit<T, 'placement_id'> => {
  const copy: Partial<T> = { ...row };
  delete copy.placement_id;
  return copy as Omit<T, 'placement_id'>;
};
const applicationView = (a: ApplicationRow) => ({
  ...a,
  entry_task_submitted_at: iso(a.entry_task_submitted_at),
  created_at: iso(a.created_at),
});
const stipendView = (s: StipendRow) => ({
  ...ungrouped(s),
  company_marked_paid_at: iso(s.company_marked_paid_at),
  intern_confirmed_at: iso(s.intern_confirmed_at),
});
const deliverableView = (d: DeliverableRow) => ({ ...ungrouped(d), submitted_at: iso(d.submitted_at) });

/** Each placement with its payments, mentor reviews and deliverables. */
async function withParts(repo: PlacementRepository, rows: PlacementRow[]) {
  const ids = rows.map((r) => r.id);
  const [stipends, reviews, deliverables] = [await repo.stipends(ids), await repo.mentorReviews(ids), await repo.deliverables(ids)];
  return rows.map((p) => ({
    ...p,
    stipends: stipends.filter((s) => s.placement_id === p.id).map(stipendView),
    mentor_reviews: reviews.filter((r) => r.placement_id === p.id).map(ungrouped),
    deliverables: deliverables.filter((d) => d.placement_id === p.id).map(deliverableView),
  }));
}

const HIRING: StaffRole[] = ['company_owner', 'recruiter'];
const ANY: StaffRole[] = ['company_owner', 'recruiter', 'dept_manager'];

/** Applying, accepting, and following an internship (specs/openapi/openapi-internships.yaml). */
export function registerPlacementRoutes(app: Router, { db }: ModuleDeps): void {
  const asCandidate = <T>(c: Ctx, work: (repo: PlacementRepository) => Promise<T>) =>
    withSession(db, requireActor(c, 'candidate'), (tx: Tx) => work(new PlacementRepository(tx)));
  const asStaff = <T>(c: Ctx, roles: StaffRole[], work: (repo: PlacementRepository) => Promise<T>) => {
    const claims = requireActor(c, 'staff');
    return withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require(...roles);
      return work(new PlacementRepository(tx));
    });
  };
  const myPlacement = async (repo: PlacementRepository, id: string) => {
    const mine = (await repo.myPlacements()).filter((p) => p.id === id);
    if (!mine.length) throw fail('placement_not_found');
    return (await withParts(repo, mine))[0]!;
  };

  app.get('/me/internship-applications', async (c) => c.json((await asCandidate(c, (repo) => repo.myApplications())).map(applicationView)));

  app.post('/me/internship-applications', async (c) => {
    const body = await readBody(c, Apply);
    const row = await asCandidate(c, (repo) => repo.apply(body.internship_id, body.motivation || null, body.entry_task_answer || null));
    return c.json(applicationView(row), 201);
  });

  app.post('/me/internship-applications/:id/withdraw', async (c) => {
    const id = idParam(c);
    await asCandidate(c, (repo) => repo.withdraw(id));
    return c.body(null, 204);
  });

  app.get('/me/placements', async (c) => c.json(await asCandidate(c, async (repo) => withParts(repo, await repo.myPlacements()))));

  app.post('/me/placements/:id/accept-terms', async (c) => {
    const id = idParam(c);
    return c.json(
      await asCandidate(c, async (repo) => {
        await repo.acceptTerms(id);
        return myPlacement(repo, id);
      }),
    );
  });

  app.post('/me/stipends/:id/confirm', async (c) => {
    const id = idParam(c);
    const body = await readBody(c, Confirm);
    const row = await asCandidate(c, async (repo) => {
      await repo.confirmStipend(id, body.received, body.note || null);
      return repo.stipend(id);
    });
    return c.json(stipendView(row));
  });

  app.post('/me/placements/:id/deliverables', async (c) => {
    const id = idParam(c);
    const body = await readBody(c, NewDeliverable);
    const row = await asCandidate(c, async (repo) => {
      const made = await repo.submitDeliverable(id, body.title, body.link, body.outcome_id ?? null, body.kind);
      return repo.deliverable(made);
    });
    return c.json(deliverableView(row), 201);
  });

  app.get('/employer/internships/:id/applications', async (c) => {
    const id = idParam(c);
    const rows = await asStaff(c, HIRING, async (repo) => {
      if (!(await repo.internshipExists(id))) throw fail('internship_not_found');
      return repo.applicationsOf(id);
    });
    return c.json(rows.map(applicationView));
  });

  app.post('/employer/internship-applications/:id/decision', async (c) => {
    const id = idParam(c);
    const body = await readBody(c, Decision);
    const row = await asStaff(c, HIRING, async (repo) => {
      await repo.application(id); // 404 before anything else
      if (body.decision === 'accept') await repo.accept(id);
      else if (body.decision === 'shortlist') await repo.setApplication(id, 'shortlisted', null);
      else {
        if (!body.reason_code) throw fail('reason_required');
        await repo.setApplication(id, 'rejected', body.reason_code);
      }
      return repo.application(id);
    });
    return c.json(applicationView(row));
  });

  app.get('/employer/placements', async (c) =>
    c.json(await asStaff(c, ANY, async (repo) => withParts(repo, await repo.companyPlacements()))),
  );

  app.post('/employer/stipends/:id/mark-paid', async (c) => {
    const id = idParam(c);
    const row = await asStaff(c, HIRING, async (repo) => {
      await repo.markPaid(id);
      return repo.stipend(id);
    });
    return c.json(stipendView(row));
  });

  app.put('/employer/mentor-reviews/:id', async (c) => {
    const id = idParam(c);
    const body = await readBody(c, MentorReview);
    await asStaff(c, ANY, (repo) => repo.review(id, body.rating, body.note));
    return c.json({ id });
  });

  app.post('/employer/deliverables/:id/review', async (c) => {
    const id = idParam(c);
    const body = await readBody(c, DeliverableReview);
    const row = await asStaff(c, ANY, (repo) => repo.reviewDeliverable(id, body.accepted, body.feedback, body.portfolio_allowed));
    return c.json(deliverableView(row));
  });

  app.post('/employer/placements/:id/complete', async (c) => {
    const id = idParam(c);
    const body = await readBody(c, Complete);
    if (body.outcome === 'recommendation' && !body.recommendation) throw fail('recommendation_required');
    await asStaff(c, ANY, (repo) => repo.complete(id, body.outcome, body.recommendation ?? null, body.note || null));
    return c.json({ id, outcome: body.outcome });
  });
}
