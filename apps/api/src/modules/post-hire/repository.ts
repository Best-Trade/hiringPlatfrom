import { BaseRepository } from '../../db/base-repository.js';
import type { ExternalEmployee, OfferInput } from './schemas.js';

// The columns migration 002 lets the application read: never the token hash.
const OFFER = `id, application_id, title, to_char(start_date, 'YYYY-MM-DD') AS start_date, salary_amount::float8 AS salary_amount,
  salary_basis::text AS salary_basis, commission_text, schedule_text, probation_months, manager_staff_id, benefits_text,
  targets_text, status::text AS status, sent_at, expires_at, responded_at, decline_reason, created_at`;

export interface OfferRow {
  id: string;
  application_id: string;
  title: string;
  start_date: string;
  salary_amount: number;
  salary_basis: string;
  commission_text: string | null;
  schedule_text: string;
  probation_months: number;
  manager_staff_id: string | null;
  benefits_text: string | null;
  targets_text: string | null;
  status: string;
  sent_at: Date | string | null;
  expires_at: Date | string | null;
  responded_at: Date | string | null;
  decline_reason: string | null;
  created_at: Date | string;
}

const offerValues = (i: OfferInput) => [
  i.title,
  i.start_date,
  i.salary_amount,
  i.salary_basis,
  i.commission_text || null,
  i.schedule_text,
  i.probation_months,
  i.manager_staff_id ?? null,
  i.benefits_text || null,
  i.targets_text || null,
];

const EMPLOYEE = `e.id, e.full_name, e.job_title, e.source::text AS source, e.status::text AS status,
  to_char(e.start_date, 'YYYY-MM-DD') AS start_date, e.phone_e164, e.manager_staff_id, e.probation_months,
  to_char(e.probation_end_date, 'YYYY-MM-DD') AS probation_end_date, e.targets_text, e.application_id,
  CASE WHEN e.status IN ('onboarding','probation') AND e.probation_months > 0 AND current_date >= e.start_date
       THEN (current_date - e.start_date + 1) END AS probation_day,
  (SELECT count(*)::int FROM app.onboarding_items i WHERE i.employee_id = e.id) AS items_total,
  (SELECT count(*)::int FROM app.onboarding_items i WHERE i.employee_id = e.id AND i.status IN ('accepted','done')) AS items_done,
  r.day_no AS review_day, to_char(r.due_on, 'YYYY-MM-DD') AS review_due`;
const REVIEW_DUE = `LEFT JOIN LATERAL (SELECT p.day_no, p.due_on FROM app.probation_reviews p
  WHERE p.employee_id = e.id AND p.submitted_at IS NULL AND e.status IN ('onboarding','probation') ORDER BY p.due_on LIMIT 1) r ON true`;

export interface EmployeeRow {
  id: string;
  full_name: string;
  job_title: string;
  source: string;
  status: string;
  start_date: string;
  phone_e164: string | null;
  manager_staff_id: string | null;
  probation_months: number;
  probation_end_date: string | null;
  targets_text: string | null;
  application_id: string | null;
  probation_day: number | null;
  items_total: number;
  items_done: number;
  review_day: number | null;
  review_due: string | null;
}

/** Offers and new employees. Row-level security keeps every query to the caller's company. */
export class PostHireRepository extends BaseRepository {
  async applicationExists(id: string): Promise<boolean> {
    return (await this.maybeOne('SELECT 1 FROM app.applications WHERE id = $1', [id])) !== null;
  }

  createOffer(applicationId: string, i: OfferInput): Promise<OfferRow> {
    return this.one<OfferRow>(
      `INSERT INTO app.offer_letters(company_id, application_id, title, start_date, salary_amount, salary_basis, commission_text,
              schedule_text, probation_months, manager_staff_id, benefits_text, targets_text, created_by)
       VALUES (app.current_company(), $1, $2, $3, $4, $5::app.salary_basis, $6, $7, $8, $9, $10, $11, app.current_user_id())
       RETURNING ${OFFER}`,
      [applicationId, ...offerValues(i)],
      'internal_error',
    );
  }

  offer(id: string): Promise<OfferRow> {
    return this.one<OfferRow>(`SELECT ${OFFER} FROM app.offer_letters WHERE id = $1`, [id], 'offer_not_found');
  }

  offersOf(applicationId: string): Promise<OfferRow[]> {
    return this.many<OfferRow>(`SELECT ${OFFER} FROM app.offer_letters WHERE application_id = $1 ORDER BY created_at DESC LIMIT 20`, [
      applicationId,
    ]);
  }

  updateOffer(id: string, i: OfferInput): Promise<OfferRow> {
    return this.one<OfferRow>(
      `UPDATE app.offer_letters SET title = $2, start_date = $3, salary_amount = $4, salary_basis = $5::app.salary_basis,
              commission_text = $6, schedule_text = $7, probation_months = $8, manager_staff_id = $9, benefits_text = $10,
              targets_text = $11
        WHERE id = $1 AND status = 'draft'
        RETURNING ${OFFER}`,
      [id, ...offerValues(i)],
      'offer_locked_after_send',
    );
  }

  /** The database makes the token, keeps its hash and returns it once, for the message only. */
  send(id: string, days: number): Promise<string> {
    return this.scalar<string>('SELECT app.send_offer($1, $2) AS v', [id, days]);
  }

  async withdraw(id: string): Promise<void> {
    await this.exec('SELECT app.withdraw_offer($1)', [id]);
  }

  /** The only way to the applicant's phone: it is written to the audit log, and the candidate sees it was opened. */
  contact(applicationId: string): Promise<{ phone_e164: string }> {
    return this.one<{ phone_e164: string }>('SELECT phone_e164 FROM app.unlock_contact($1)', [applicationId], 'application_not_found');
  }

  byToken(token: string) {
    return this.maybeOne<Record<string, unknown> & { start_date: Date | string; expires_at: Date | string; status: string }>(
      `SELECT company_name, title, to_char(start_date, 'YYYY-MM-DD') AS start_date, salary_amount::float8 AS salary_amount,
              salary_basis::text AS salary_basis, commission_text, schedule_text, probation_months, benefits_text, expires_at,
              status::text AS status
         FROM app.offer_by_token($1)`,
      [token],
    );
  }

  respond(token: string, accept: boolean, reason: string | null): Promise<string | null> {
    return this.scalar<string | null>('SELECT app.respond_offer($1, $2, $3) AS v', [token, accept, reason]);
  }

  employees(status: string | null, source: string | null): Promise<EmployeeRow[]> {
    return this.many<EmployeeRow>(
      `SELECT ${EMPLOYEE} FROM app.employees e ${REVIEW_DUE}
        WHERE ($1::text IS NULL OR e.status::text = $1) AND ($2::text IS NULL OR e.source::text = $2)
        ORDER BY e.start_date DESC, e.id LIMIT 200`,
      [status, source],
    );
  }

  counts(): Promise<{ status: string; n: number }[]> {
    return this.many('SELECT status::text AS status, count(*)::int AS n FROM app.employees GROUP BY status');
  }

  employee(id: string): Promise<EmployeeRow> {
    return this.one<EmployeeRow>(`SELECT ${EMPLOYEE} FROM app.employees e ${REVIEW_DUE} WHERE e.id = $1`, [id]);
  }

  addExternal(i: ExternalEmployee): Promise<{ id: string }> {
    return this.one<{ id: string }>(
      `INSERT INTO app.employees(company_id, source, full_name, phone_e164, job_title, manager_staff_id, start_date, probation_months,
              targets_text)
       VALUES (app.current_company(), 'external', $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        i.full_name,
        i.phone_e164 ?? null,
        i.job_title,
        i.manager_staff_id ?? null,
        i.start_date,
        i.probation_months,
        i.targets_text || null,
      ],
      'internal_error',
    );
  }
}
