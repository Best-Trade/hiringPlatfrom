import { withSession, type Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { idParam, readBody, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { StaffAccess, type StaffRole } from '../../shared/staff-access.js';
import type { Ctx, Router } from '../../types.js';
import { AuditLog } from '../platform/index.js';
import { ProbationRepository, type DecisionRow, type ItemRow, type ReviewRow } from './probation.repository.js';
import { PostHireRepository } from './repository.js';
import { DecisionInput, ItemInput, ItemUpdate, ReviewInput, TemplateInput } from './schemas.js';

const iso = (v: Date | string | null) => (v === null ? null : new Date(v).toISOString());
const itemView = (i: ItemRow) => ({ ...i, uploaded_at: iso(i.uploaded_at), reviewed_at: iso(i.reviewed_at) });
const reviewView = (r: ReviewRow) => ({ ...r, submitted_at: iso(r.submitted_at) });
const decisionView = (d: DecisionRow) => ({ ...d, decided_at: iso(d.decided_at) });

const HIRING: StaffRole[] = ['company_owner', 'recruiter'];
const ANY: StaffRole[] = ['company_owner', 'recruiter', 'dept_manager'];

/** Onboarding items and template, probation reviews and the final decision (specs/openapi/openapi-post-hire.yaml). */
export function registerProbationRoutes(app: Router, { db }: ModuleDeps): void {
  const asStaff = <T>(c: Ctx, roles: StaffRole[], work: (repo: ProbationRepository, tx: Tx) => Promise<T>) => {
    const claims = requireActor(c, 'staff');
    return withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require(...roles);
      return work(new ProbationRepository(tx), tx);
    });
  };
  /** 404 for an employee the caller cannot see, before anything about them is read. */
  const employee = (tx: Tx, id: string) => new PostHireRepository(tx).employee(id);

  app.get('/employer/employees/:id/onboarding', async (c) => {
    const id = idParam(c);
    const rows = await asStaff(c, ANY, async (repo, tx) => {
      await employee(tx, id);
      return repo.items(id);
    });
    return c.json(rows.map(itemView));
  });

  app.post('/employer/employees/:id/onboarding', async (c) => {
    const id = idParam(c);
    const input = await readBody(c, ItemInput);
    const row = await asStaff(c, HIRING, async (repo, tx) => {
      await employee(tx, id);
      return repo.addItem(id, input);
    });
    return c.json(itemView(row), 201);
  });

  app.patch('/employer/onboarding-items/:id', async (c) => {
    const id = idParam(c);
    const { status, reject_note } = await readBody(c, ItemUpdate);
    const row = await asStaff(c, ANY, async (repo) => {
      const item = await repo.item(id);
      if (status === 'rejected' && !reject_note) throw fail('reject_note_required');
      // A task is pending or done; a document is only accepted or rejected, and only once it was uploaded (the database).
      const allowed = item.kind === 'task' ? ['pending', 'done'] : ['accepted', 'rejected'];
      if (!allowed.includes(status)) throw fail('item_status_not_allowed');
      await repo.setItem(id, status, status === 'rejected' ? reject_note! : null);
      return repo.item(id);
    });
    return c.json(itemView(row));
  });

  app.get('/employer/onboarding-template', async (c) => c.json(await asStaff(c, HIRING, (repo) => repo.template())));

  app.put('/employer/onboarding-template', async (c) => {
    const items = await readBody(c, TemplateInput);
    const saved = await asStaff(c, ['company_owner'], async (repo) => {
      await repo.replaceTemplate(items);
      return repo.template();
    });
    return c.json(saved);
  });

  app.get('/employer/employees/:id/probation', async (c) => {
    const id = idParam(c);
    const view = await asStaff(c, ANY, async (repo, tx) => {
      const e = await employee(tx, id);
      const decision = await repo.decision(id);
      return {
        probation_months: e.probation_months,
        probation_end_date: e.probation_end_date,
        reviews: (await repo.reviews(id)).map(reviewView),
        decision: decision && decisionView(decision),
      };
    });
    return c.json(view);
  });

  app.put('/employer/probation-reviews/:id', async (c) => {
    const id = idParam(c);
    const input = await readBody(c, ReviewInput);
    const row = await asStaff(c, ANY, (repo) => repo.submitReview(id, input.rating, input.note || null));
    return c.json(reviewView(row));
  });

  app.post('/employer/employees/:id/probation-decision', async (c) => {
    const id = idParam(c);
    const input = await readBody(c, DecisionInput);
    const row = await asStaff(c, HIRING, async (repo, tx) => {
      await employee(tx, id);
      if (input.outcome === 'end' && !input.end_reason) throw fail('end_reason_required');
      if (await repo.decision(id)) throw fail('probation_already_decided');
      const d = await repo.decide(id, input);
      await new AuditLog(tx).staffAction('probation.decide', 'employee', id, { outcome: input.outcome });
      return d;
    });
    return c.json(decisionView(row), 201);
  });
}
