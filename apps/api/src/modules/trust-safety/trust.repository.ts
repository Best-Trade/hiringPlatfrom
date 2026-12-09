import { BaseRepository } from '../../db/base-repository.js';

export interface MyReportRow {
  id: string;
  target_kind: string;
  reason_code: string;
  decision: string | null;
  created_at: Date | string;
  decided_at: Date | string | null;
}

export interface AdminReportRow extends MyReportRow {
  priority: number;
  from_kind: string;
  company_id: string | null;
  job_id: string | null;
  target_candidate_id: string | null;
  body: string;
  escalated_at: Date | string | null;
  overdue: boolean;
}

export interface HideEventRow {
  id: string;
  job_id: string;
  reason_code: string;
  report_count: number;
  created_at: Date | string;
  response_due_at: Date | string;
  company_response: string | null;
  responded_at: Date | string | null;
  decision: string | null;
  decided_at: Date | string | null;
}

/**
 * Reports, job hiding and company verification (migration 004). Every write is a database function; reads stay on row-level security:
 * a company never sees candidates' reports (T-R5), a reporter sees only their own, an admin sees all.
 */
export class TrustRepository extends BaseRepository {
  reportJob(jobId: string, reason: string, body: string | null, evidence: string | null): Promise<string> {
    return this.scalar<string>('SELECT app.report_job($1, $2, $3, $4) AS v', [jobId, reason, body, evidence]);
  }

  reportCompany(companyId: string, reason: string, body: string | null, evidence: string | null): Promise<string> {
    return this.scalar<string>('SELECT app.report_company($1, $2, $3, $4) AS v', [companyId, reason, body, evidence]);
  }

  reportCandidate(candidateId: string, reason: string, body: string | null): Promise<string> {
    return this.scalar<string>('SELECT app.report_candidate($1, $2, $3) AS v', [candidateId, reason, body]);
  }

  myReports(): Promise<MyReportRow[]> {
    return this.many<MyReportRow>(
      `SELECT id, target_kind, reason_code, decision, created_at, decided_at FROM app.complaints
        WHERE from_kind = 'candidate' AND from_id = app.current_candidate() ORDER BY created_at DESC, id LIMIT 200`,
    );
  }

  /** The admin queue: priority 1 first, then oldest; anything undecided for more than report_review_hours is overdue. */
  adminReports(status: string | null, priority: number | null): Promise<AdminReportRow[]> {
    return this.many<AdminReportRow>(
      `SELECT id, target_kind, reason_code, decision, created_at, decided_at, priority, from_kind, company_id, job_id,
              target_candidate_id, body, escalated_at,
              decision IS NULL AND created_at < now() - make_interval(hours => app.setting_int('report_review_hours', 24)) AS overdue
         FROM app.complaints
        WHERE ($1::text IS NULL
               OR ($1 = 'open' AND decision IS NULL)
               OR ($1 = 'escalated' AND decision IS NULL AND escalated_at IS NOT NULL)
               OR ($1 = 'decided' AND decision IS NOT NULL))
          AND ($2::int IS NULL OR priority = $2)
        ORDER BY (decision IS NULL) DESC, priority, created_at, id
        LIMIT 500`,
      [status, priority],
    );
  }

  decideReport(id: string, decision: string, resolution: string): Promise<void> {
    return this.exec('SELECT app.decide_complaint($1, $2, $3)', [id, decision, resolution]);
  }

  myHideEvents(): Promise<HideEventRow[]> {
    return this.many<HideEventRow>(
      `SELECT id, job_id, reason_code, report_count, created_at, response_due_at, company_response, responded_at, decision, decided_at
         FROM app.job_hide_events ORDER BY created_at DESC, id LIMIT 200`,
    );
  }

  respondToHide(id: string, response: string): Promise<void> {
    return this.exec('SELECT app.respond_to_job_hide($1, $2)', [id, response]);
  }

  decideHide(id: string, decision: string, reason: string): Promise<void> {
    return this.exec('SELECT app.decide_job_hide($1, $2, $3)', [id, decision, reason]);
  }

  verificationState() {
    return this.maybeOne<{ verification: string; expires_at: Date | string | null }>(
      'SELECT verification::text AS verification, verification_expires_at AS expires_at FROM app.companies WHERE id = app.current_company()',
    );
  }

  /** The latest document of each type: status and the reason the company may see. Never the storage key. */
  verificationDocuments() {
    return this.many<{ doc_type: string; status: string; reason_code: string | null; note: string | null; created_at: Date | string }>(
      `SELECT DISTINCT ON (doc_type) doc_type::text, status::text, reason_code, note, created_at
         FROM app.company_documents WHERE company_id = app.current_company() ORDER BY doc_type, created_at DESC`,
    );
  }

  requestVerification(): Promise<void> {
    return this.exec('SELECT app.request_verification()');
  }

  async companyExists(companyId: string): Promise<boolean> {
    return (await this.maybeOne('SELECT 1 FROM app.companies WHERE id = $1', [companyId])) !== null;
  }

  recordVerificationCall(companyId: string, result: string, phone: string, note: string | null): Promise<string> {
    return this.scalar<string>('SELECT app.record_verification_call($1, $2, $3, $4) AS v', [companyId, result, phone, note]);
  }

  decideVerification(companyId: string, decision: string, reason: string | null, note: string | null): Promise<void> {
    return this.exec('SELECT app.verify_company($1, $2, $3, $4)', [companyId, decision, reason, note]);
  }
}
