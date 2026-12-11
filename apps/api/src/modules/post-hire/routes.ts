import { withSession, type Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { Ctx, Router } from '../../types.js';
import { AuditLog } from '../platform/index.js';
import { PostHireRepository, type EmployeeRow, type OfferRow } from './repository.js';
import { EmployeesQuery, ExternalEmployee, OfferInput, OfferResponse, SendInput } from './schemas.js';

const iso = (v: Date | string | null) => (v === null ? null : new Date(v).toISOString());
const offerView = (o: OfferRow) => ({
  ...o,
  sent_at: iso(o.sent_at),
  expires_at: iso(o.expires_at),
  responded_at: iso(o.responded_at),
  created_at: iso(o.created_at),
});

function employeeView({ items_total, items_done, review_day, review_due, ...e }: EmployeeRow) {
  const docsMissing = e.status === 'onboarding' && items_done < items_total;
  return {
    ...e,
    onboarding_progress: { done: items_done, total: items_total },
    next_action: review_day ? `review_due_${review_day}` : docsMissing ? 'docs_missing' : null,
    next_action_due: review_due,
  };
}

/** The list shows less than one employee's own page: no phone, no targets. */
function summary(e: EmployeeRow) {
  const { phone_e164, manager_staff_id, probation_end_date, targets_text, application_id, probation_months, ...rest } = employeeView(e);
  void [phone_e164, manager_staff_id, probation_end_date, targets_text, application_id, probation_months];
  return rest;
}

/** The link tokens the database makes are 24 random bytes in hex. Anything else cannot exist. */
function offerToken(c: Ctx): string {
  const token = c.req.param('token') ?? '';
  if (!/^[0-9a-f]{48}$/.test(token)) throw fail('offer_link_invalid');
  return token;
}

/** Offer letters, the candidate's offer link, and the new employees (specs/openapi/openapi-post-hire.yaml). */
export function registerPostHireRoutes(app: Router, { db, sms, log, webBaseUrl }: ModuleDeps): void {
  /** A staff request: the role is checked in the same transaction as the work. */
  const asStaff = <T>(
    c: Ctx,
    roles: ('company_owner' | 'recruiter' | 'dept_manager')[],
    work: (repo: PostHireRepository, tx: Tx) => Promise<T>,
  ) => {
    const claims = requireActor(c, 'staff');
    return withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require(...roles);
      return work(new PostHireRepository(tx), tx);
    });
  };
  const HIRING = ['company_owner', 'recruiter'] as const;
  const ANY = ['company_owner', 'recruiter', 'dept_manager'] as const;

  app.get('/employer/applications/:id/offers', async (c) => {
    const id = idParam(c);
    const rows = await asStaff(c, [...HIRING], async (repo) => {
      if (!(await repo.applicationExists(id))) throw fail('application_not_found');
      return repo.offersOf(id);
    });
    return c.json(rows.map(offerView));
  });

  app.post('/employer/applications/:id/offers', async (c) => {
    const id = idParam(c);
    const input = await readBody(c, OfferInput);
    const row = await asStaff(c, [...HIRING], async (repo) => {
      if (!(await repo.applicationExists(id))) throw fail('application_not_found');
      return repo.createOffer(id, input);
    });
    return c.json(offerView(row), 201);
  });

  app.get('/employer/offers/:id', async (c) => {
    const id = idParam(c);
    return c.json(offerView(await asStaff(c, [...HIRING], (repo) => repo.offer(id))));
  });

  app.patch('/employer/offers/:id', async (c) => {
    const id = idParam(c);
    const input = await readBody(c, OfferInput);
    const row = await asStaff(c, [...HIRING], async (repo) => {
      await repo.offer(id); // 404 before 409
      return repo.updateOffer(id, input);
    });
    return c.json(offerView(row));
  });

  app.post('/employer/offers/:id/send', async (c) => {
    const id = idParam(c);
    const { expiry_days } = await readBody(c, SendInput);
    const sent = await asStaff(c, [...HIRING], async (repo) => {
      const token = await repo.send(id, expiry_days);
      const offer = await repo.offer(id);
      const { phone_e164 } = await repo.contact(offer.application_id);
      return { token, offer, phone: phone_e164 };
    });
    // After the commit, like the interview links: a failed message never undoes the offer, and neither is logged.
    const url = `${webBaseUrl}/o/${sent.token}`;
    let delivered = true;
    try {
      await sms.sendText(sent.phone, `عندك عرض شغل. شوف التفاصيل ورد من هنا:\n${url}`, { kind: 'offer', url });
    } catch (e) {
      delivered = false;
      log.warn('sms_failed', { kind: 'offer', error: e instanceof Error ? e.message.slice(0, 60) : 'unknown' });
    }
    return c.json({ ...offerView(sent.offer), sms: delivered ? 'sent' : 'failed' });
  });

  app.post('/employer/offers/:id/withdraw', async (c) => {
    const id = idParam(c);
    await asStaff(c, [...HIRING], (repo) => repo.withdraw(id));
    return c.body(null, 204);
  });

  app.get('/links/offers/:token', async (c) => {
    const token = offerToken(c);
    const offer = await withSession(db, null, (tx) => new PostHireRepository(tx).byToken(token));
    if (!offer) throw fail('offer_link_invalid');
    return c.json({ ...offer, expires_at: iso(offer.expires_at), notice_ar: 'خطاب العرض مش عقد عمل. العقد الرسمي بيتعمل مع الشركة.' });
  });

  app.post('/links/offers/:token/respond', async (c) => {
    const token = offerToken(c);
    const input = await readBody(c, OfferResponse);
    const result = await withSession(db, null, async (tx) => {
      const repo = new PostHireRepository(tx);
      await repo.respond(token, input.accept, input.accept ? null : (input.decline_reason ?? null));
      return (await repo.byToken(token))?.status ?? 'expired';
    });
    return c.json({ result, onboarding_link: null });
  });

  app.get('/employer/employees', async (c) => {
    const q = readQuery(c, EmployeesQuery);
    const { rows, counts } = await asStaff(c, [...ANY], async (repo) => ({
      rows: await repo.employees(q.status ?? null, q.source ?? null),
      counts: await repo.counts(),
    }));
    return c.json({ items: rows.map(summary), counts: Object.fromEntries(counts.map((r) => [r.status, r.n])), next_cursor: null });
  });

  app.post('/employer/employees', async (c) => {
    const input = await readBody(c, ExternalEmployee);
    const row = await asStaff(c, [...HIRING], async (repo, tx) => {
      const { id } = await repo.addExternal(input);
      await new AuditLog(tx).staffAction('employee.add_external', 'employee', id);
      return repo.employee(id);
    });
    return c.json(employeeView(row), 201);
  });

  app.get('/employer/employees/:id', async (c) => {
    const id = idParam(c);
    return c.json(employeeView(await asStaff(c, [...ANY], (repo) => repo.employee(id))));
  });
}
