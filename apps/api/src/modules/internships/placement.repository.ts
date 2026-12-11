import { BaseRepository } from '../../db/base-repository.js';

const APPLICATION = `id, internship_id, status::text AS status, motivation, entry_task_answer, entry_task_submitted_at, created_at`;
const PLACEMENT = `p.id, p.internship_id, p.status::text AS status, to_char(p.starts_on, 'YYYY-MM-DD') AS starts_on,
  to_char(p.ends_on, 'YYYY-MM-DD') AS ends_on, p.stipend_monthly::float8 AS stipend_monthly, p.outcome::text AS outcome,
  p.recommendation`;
// Never the proof's storage key, only whether there is one.
const STIPEND = `id, placement_id, period_no, amount::float8 AS amount, to_char(due_on, 'YYYY-MM-DD') AS due_on, status::text AS status,
  company_marked_paid_at, (proof_storage_key IS NOT NULL) AS has_proof, intern_confirmed_at`;
const DELIVERABLE = `id, placement_id, outcome_id, title, kind::text AS kind, link_or_key AS link, submitted_at, accepted, mentor_feedback,
  portfolio_allowed`;

export interface ApplicationRow {
  id: string;
  internship_id: string;
  status: string;
  motivation: string | null;
  entry_task_answer: string | null;
  entry_task_submitted_at: Date | string | null;
  created_at: Date | string;
}
export interface PlacementRow {
  id: string;
  title?: string | null;
  [k: string]: unknown;
}
export interface StipendRow {
  id: string;
  placement_id: string;
  company_marked_paid_at: Date | string | null;
  intern_confirmed_at: Date | string | null;
  [k: string]: unknown;
}
export interface DeliverableRow {
  id: string;
  placement_id: string;
  submitted_at: Date | string;
  [k: string]: unknown;
}

/**
 * Internship applications and what happens after acceptance (migration 003). Row-level security decides who sees a row: the
 * intern their own, the company's owner and recruiters all of theirs, a mentor only their own interns.
 */
export class PlacementRepository extends BaseRepository {
  // ----- the candidate -----
  apply(internshipId: string, motivation: string | null, answer: string | null): Promise<ApplicationRow> {
    return this.one<ApplicationRow>(
      // company_id is filled by the table's trigger, which also refuses a closed internship and a missing consent.
      `INSERT INTO app.internship_applications(internship_id, candidate_id, motivation, entry_task_answer, entry_task_submitted_at)
       VALUES ($1, app.current_candidate(), $2, $3, CASE WHEN $3::text IS NULL THEN NULL ELSE now() END)
       RETURNING ${APPLICATION}`,
      [internshipId, motivation, answer],
      'internal_error',
    );
  }

  myApplications(): Promise<ApplicationRow[]> {
    return this.many<ApplicationRow>(
      `SELECT ${APPLICATION} FROM app.internship_applications WHERE candidate_id = app.current_candidate() ORDER BY created_at DESC`,
    );
  }

  async withdraw(id: string): Promise<void> {
    await this.one(
      `UPDATE app.internship_applications SET status = 'withdrawn'
        WHERE id = $1 AND candidate_id = app.current_candidate() AND status IN ('submitted','shortlisted') RETURNING id`,
      [id],
    );
  }

  myPlacements(): Promise<PlacementRow[]> {
    return this.many<PlacementRow>(
      `SELECT ${PLACEMENT} FROM app.internship_placements p WHERE p.candidate_id = app.current_candidate() ORDER BY p.starts_on DESC`,
    );
  }

  async acceptTerms(id: string): Promise<void> {
    await this.exec('SELECT app.intern_accept_terms($1)', [id]);
  }

  async confirmStipend(id: string, received: boolean, note: string | null): Promise<void> {
    await this.exec('SELECT app.intern_confirm_stipend($1, $2, $3)', [id, received, note]);
  }

  submitDeliverable(placementId: string, title: string, link: string, outcome: string | null, kind: string): Promise<string> {
    return this.scalar<string>('SELECT app.intern_submit_deliverable($1, $2, $3, $4, $5::app.deliverable_kind) AS v', [
      placementId,
      title,
      link,
      outcome,
      kind,
    ]);
  }

  // ----- the company -----
  async internshipExists(id: string): Promise<boolean> {
    return (await this.maybeOne('SELECT 1 FROM app.internships WHERE id = $1', [id])) !== null;
  }

  applicationsOf(internshipId: string): Promise<ApplicationRow[]> {
    return this.many<ApplicationRow>(
      `SELECT ${APPLICATION} FROM app.internship_applications
        WHERE internship_id = $1 AND status <> 'withdrawn' ORDER BY created_at`,
      [internshipId],
    );
  }

  application(id: string): Promise<ApplicationRow> {
    return this.one<ApplicationRow>(`SELECT ${APPLICATION} FROM app.internship_applications WHERE id = $1`, [id], 'application_not_found');
  }

  async accept(id: string): Promise<void> {
    await this.exec('SELECT app.accept_intern($1)', [id]);
  }

  async setApplication(id: string, status: 'shortlisted' | 'rejected', reason: string | null): Promise<void> {
    await this.one(
      `UPDATE app.internship_applications SET status = $2::app.intern_app_status, decided_by = app.current_user_id(), reason_code = $3
        WHERE id = $1 AND status IN ('submitted','shortlisted') RETURNING id`,
      [id, status, reason],
      'application_not_acceptable',
    );
  }

  companyPlacements(): Promise<PlacementRow[]> {
    return this.many<PlacementRow>(
      `SELECT ${PLACEMENT}, i.title FROM app.internship_placements p JOIN app.internships i ON i.id = p.internship_id
        ORDER BY p.starts_on DESC, p.id LIMIT 100`,
    );
  }

  async markPaid(id: string): Promise<void> {
    await this.exec('SELECT app.company_mark_stipend_paid($1)', [id]);
  }

  async review(id: string, rating: string, note: string): Promise<void> {
    await this.one(
      `UPDATE app.mentor_reviews SET rating = $2::app.probation_rating, note = $3, reviewer_id = app.current_user_id(), submitted_at = now()
        WHERE id = $1 RETURNING id`,
      [id, rating, note],
    );
  }

  reviewDeliverable(id: string, accepted: boolean, feedback: string, portfolio: boolean): Promise<DeliverableRow> {
    return this.one<DeliverableRow>(
      `UPDATE app.internship_deliverables
          SET accepted = $2, mentor_feedback = $3, portfolio_allowed = $4, reviewed_by = app.current_user_id(), reviewed_at = now()
        WHERE id = $1 RETURNING ${DELIVERABLE}`,
      [id, accepted, feedback, portfolio],
    );
  }

  async complete(id: string, outcome: string, recommendation: string | null, note: string | null): Promise<void> {
    await this.exec('SELECT app.complete_placement($1, $2::app.placement_outcome, $3, $4)', [id, outcome, recommendation, note]);
  }

  // ----- both sides: only the rows the caller may see -----
  stipends(placementIds: string[]): Promise<StipendRow[]> {
    return this.many<StipendRow>(`SELECT ${STIPEND} FROM app.stipend_payments WHERE placement_id = ANY($1::uuid[]) ORDER BY period_no`, [
      placementIds,
    ]);
  }

  stipend(id: string): Promise<StipendRow> {
    return this.one<StipendRow>(`SELECT ${STIPEND} FROM app.stipend_payments WHERE id = $1`, [id], 'payment_not_found');
  }

  mentorReviews(placementIds: string[]) {
    return this.many<{ id: string; placement_id: string; week_no: number; due_on: string; rating: string | null; note: string | null }>(
      `SELECT id, placement_id, week_no, to_char(due_on, 'YYYY-MM-DD') AS due_on, rating::text AS rating, note
         FROM app.mentor_reviews WHERE placement_id = ANY($1::uuid[]) ORDER BY week_no`,
      [placementIds],
    );
  }

  deliverables(placementIds: string[]): Promise<DeliverableRow[]> {
    return this.many<DeliverableRow>(
      `SELECT ${DELIVERABLE} FROM app.internship_deliverables WHERE placement_id = ANY($1::uuid[]) ORDER BY submitted_at`,
      [placementIds],
    );
  }

  deliverable(id: string): Promise<DeliverableRow> {
    return this.one<DeliverableRow>(`SELECT ${DELIVERABLE} FROM app.internship_deliverables WHERE id = $1`, [id]);
  }
}
