import { BaseRepository } from '../../db/base-repository.js';
import type { DecisionInput, ItemInput } from './schemas.js';

// The columns migration 002 lets the application read: never a document's storage key.
const ITEM = `id, kind::text AS kind, title, assignee::text AS assignee, sensitive, sort_order, status::text AS status, uploaded_at,
  reviewed_at, reject_note, to_char(purge_after, 'YYYY-MM-DD') AS purge_after, (purged_at IS NOT NULL) AS purged`;
const REVIEW = `id, day_no, to_char(due_on, 'YYYY-MM-DD') AS due_on, rating::text AS rating, note, submitted_at`;
const DECISION = `id, outcome::text AS outcome, end_reason::text AS end_reason, targets_met, note, decided_by, decided_at`;

export interface ItemRow {
  id: string;
  kind: string;
  title: string;
  assignee: string;
  sensitive: boolean;
  sort_order: number;
  status: string;
  uploaded_at: Date | string | null;
  reviewed_at: Date | string | null;
  reject_note: string | null;
  purge_after: string | null;
  purged: boolean;
}
export interface ReviewRow {
  id: string;
  day_no: number;
  due_on: string;
  rating: string | null;
  note: string | null;
  submitted_at: Date | string | null;
}
export interface DecisionRow {
  id: string;
  outcome: string;
  end_reason: string | null;
  targets_met: string;
  note: string | null;
  decided_by: string;
  decided_at: Date | string;
}

/** Onboarding and probation. Row-level security hides sensitive documents from a department manager. */
export class ProbationRepository extends BaseRepository {
  items(employeeId: string): Promise<ItemRow[]> {
    return this.many<ItemRow>(`SELECT ${ITEM} FROM app.onboarding_items WHERE employee_id = $1 ORDER BY sort_order, title, id`, [
      employeeId,
    ]);
  }

  addItem(employeeId: string, i: ItemInput): Promise<ItemRow> {
    return this.one<ItemRow>(
      `INSERT INTO app.onboarding_items(company_id, employee_id, kind, title, assignee, sensitive, sort_order)
       VALUES (app.current_company(), $1, $2::app.onboarding_kind, $3, $4::app.onboarding_assignee, $5, $6)
       RETURNING ${ITEM}`,
      [employeeId, i.kind, i.title, i.assignee, i.sensitive, i.sort_order],
      'internal_error',
    );
  }

  item(id: string): Promise<ItemRow> {
    return this.one<ItemRow>(`SELECT ${ITEM} FROM app.onboarding_items WHERE id = $1`, [id]);
  }

  async setItem(id: string, status: string, note: string | null): Promise<void> {
    await this.exec('UPDATE app.onboarding_items SET status = $2::app.onboarding_status, reject_note = $3 WHERE id = $1', [
      id,
      status,
      note,
    ]);
  }

  template() {
    return this.many<Omit<ItemInput, never>>(
      `SELECT kind::text AS kind, title, assignee::text AS assignee, sensitive, sort_order::int AS sort_order
         FROM app.onboarding_template_items WHERE company_id = app.current_company() AND active ORDER BY sort_order, title`,
    );
  }

  /** The whole template is replaced. It only affects employees added afterwards. */
  async replaceTemplate(items: ItemInput[]): Promise<void> {
    await this.exec('DELETE FROM app.onboarding_template_items WHERE company_id = app.current_company()');
    for (const [n, i] of items.entries()) {
      await this.exec(
        `INSERT INTO app.onboarding_template_items(company_id, kind, title, assignee, sensitive, sort_order)
         VALUES (app.current_company(), $1::app.onboarding_kind, $2, $3::app.onboarding_assignee, $4, $5)`,
        [i.kind, i.title, i.assignee, i.sensitive, n],
      );
    }
  }

  reviews(employeeId: string): Promise<ReviewRow[]> {
    return this.many<ReviewRow>(`SELECT ${REVIEW} FROM app.probation_reviews WHERE employee_id = $1 ORDER BY day_no`, [employeeId]);
  }

  /** Signed with the reviewer's own id; row-level security lets a department manager review only their own people. */
  submitReview(id: string, rating: string, note: string | null): Promise<ReviewRow> {
    return this.one<ReviewRow>(
      `UPDATE app.probation_reviews SET rating = $2::app.probation_rating, note = $3, reviewer_id = app.current_user_id(),
              submitted_at = now()
        WHERE id = $1 RETURNING ${REVIEW}`,
      [id, rating, note],
    );
  }

  decision(employeeId: string): Promise<DecisionRow | null> {
    return this.maybeOne<DecisionRow>(`SELECT ${DECISION} FROM app.probation_decisions WHERE employee_id = $1`, [employeeId]);
  }

  /** Once only (unique per employee). The database moves the employee and fills the 90-day outcome. */
  decide(employeeId: string, i: DecisionInput): Promise<DecisionRow> {
    return this.one<DecisionRow>(
      `INSERT INTO app.probation_decisions(company_id, employee_id, outcome, end_reason, targets_met, note, decided_by)
       VALUES (app.current_company(), $1, $2::app.probation_outcome, $3::app.probation_end_reason, $4, $5, app.current_user_id())
       RETURNING ${DECISION}`,
      [employeeId, i.outcome, i.outcome === 'end' ? i.end_reason : null, i.targets_met, i.note || null],
      'internal_error',
    );
  }
}
