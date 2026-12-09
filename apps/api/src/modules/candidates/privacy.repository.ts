import { BaseRepository } from '../../db/base-repository.js';
import type { AppealInput, AppealResolution } from './privacy.schemas.js';

export interface AppealRow {
  id: string;
  kind: string;
  application_id: string | null;
  target_fact_id: string | null;
  body: string;
  proposed_value: Record<string, unknown> | null;
  status: string;
  due_at: Date | string;
  resolution_note: string | null;
  resolved_at: Date | string | null;
  created_at: Date | string;
  candidate_id: string;
  company_id: string | null;
  overdue: boolean;
}

export interface DeletionRow {
  id: string;
  candidate_id: string;
  status: string;
  due_at: Date | string;
  created_at: Date | string;
  done_at: Date | string | null;
  overdue: boolean;
}

const APPEAL = `SELECT id, kind::text AS kind, application_id, target_fact_id, body, proposed_value, status::text AS status, due_at,
                       resolution_note, resolved_at, created_at, candidate_id, company_id,
                       (status IN ('submitted','in_review') AND due_at < now()) AS overdue
                  FROM app.appeals`;

/** Appeals and privacy requests (migration 026). Reads go through row-level security; writes through the functions. */
export class PrivacyRepository extends BaseRepository {
  createAppeal(i: AppealInput): Promise<string> {
    return this.scalar<string>('SELECT app.create_appeal($1::app.appeal_kind, $2, $3, $4, $5::jsonb) AS v', [
      i.kind,
      i.application_id ?? null,
      i.target_fact_id ?? null,
      i.body,
      i.proposed_value === undefined ? null : JSON.stringify(i.proposed_value),
    ]);
  }

  appeal(id: string): Promise<AppealRow> {
    return this.one<AppealRow>(`${APPEAL} WHERE id = $1`, [id], 'appeal_not_found');
  }

  myAppeals(): Promise<AppealRow[]> {
    return this.many<AppealRow>(`${APPEAL} WHERE candidate_id = app.current_candidate() ORDER BY created_at DESC`);
  }

  /** The company's own disputes and review requests (row-level security limits it to the company). */
  companyAppeals(): Promise<AppealRow[]> {
    return this.many<AppealRow>(
      `${APPEAL} WHERE company_id = app.current_company() AND kind IN ('result_dispute','human_review') ORDER BY due_at`,
    );
  }

  adminAppeals(overdueOnly: boolean): Promise<AppealRow[]> {
    return this.many<AppealRow>(
      `${APPEAL} WHERE NOT $1::boolean OR (status IN ('submitted','in_review') AND due_at < now()) ORDER BY due_at LIMIT 200`,
      [overdueOnly],
    );
  }

  async resolveAppeal(id: string, r: AppealResolution): Promise<void> {
    await this.exec('SELECT app.resolve_appeal($1, $2, $3, $4::jsonb)', [
      id,
      r.decision,
      r.resolution_note,
      r.updated_fact === undefined ? null : JSON.stringify(r.updated_fact),
    ]);
  }

  dataAccess(): Promise<Array<{ at: Date | string; company_name: string; action: string }>> {
    return this.many('SELECT at, company_name, action FROM app.my_data_access()');
  }

  dataExport(): Promise<Record<string, unknown>> {
    return this.scalar('SELECT app.my_data_export() AS v');
  }

  requestDeletion(): Promise<string> {
    return this.scalar<string>('SELECT app.request_deletion() AS v');
  }

  deletion(id: string): Promise<DeletionRow> {
    return this.one<DeletionRow>(
      `SELECT id, candidate_id, status::text AS status, due_at, created_at, done_at,
              (status IN ('open','in_progress') AND due_at < now()) AS overdue
         FROM app.deletion_requests WHERE id = $1`,
      [id],
      'deletion_not_found',
    );
  }

  deletions(): Promise<DeletionRow[]> {
    return this.many<DeletionRow>(
      `SELECT id, candidate_id, status::text AS status, due_at, created_at, done_at,
              (status IN ('open','in_progress') AND due_at < now()) AS overdue
         FROM app.deletion_requests ORDER BY (status IN ('open','in_progress')) DESC, due_at LIMIT 200`,
    );
  }

  executeDeletion(id: string): Promise<{ storage_keys: string[]; companies_notified: number; applications_withdrawn: number }> {
    return this.scalar('SELECT app.execute_deletion($1) AS v', [id]);
  }
}
