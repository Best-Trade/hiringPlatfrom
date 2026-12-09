import { BaseRepository } from '../../db/base-repository.js';

export interface ApplicantRowColumns {
  application_id: string;
  full_name: string;
  city: string | null;
  method: string;
  status: string;
  submitted_at: Date | string;
  required_total: number;
  required_answered: number;
  has_voice_interview: boolean;
  sort_ts: string;
}

export interface CheckColumns {
  application_id: string;
  text: string;
  kind: string;
  is_uncertain: boolean;
  confirmed: boolean | null;
}

export interface DetailColumns extends ApplicantRowColumns {
  job_id: string;
  contact_unlocked_at: Date | string | null;
  first_viewed_at: Date | string | null;
}

export interface AnswerColumns {
  question_id: string;
  prompt: string;
  qtype: string;
  answer: unknown;
}

export interface HistoryColumns {
  from_status: string | null;
  to_status: string;
  changed_by_kind: string;
  reason_code: string | null;
  note: string | null;
  changed_at: Date | string;
}

export interface FactColumns {
  id: string;
  fact_type: string;
  value: unknown;
  source: string;
  source_excerpt: string | null;
  status: string;
  fact_date: string | null;
}

export interface BulkResult {
  operation_id: string;
  to_status: string;
  moved: number;
  undo_expires_at: string;
  results: Array<{ application_id: string; outcome: 'moved' | 'unchanged' | 'refused'; reason: string | null }>;
}

export interface UndoResult {
  operation_id: string;
  restored: number;
  results: Array<{ application_id: string; outcome: 'restored' | 'skipped' }>;
}

export interface ApplicantFilter {
  jobId: string;
  status: string | null;
  /** 'pending' rows only (no match result yet), or every row */
  onlyPending: boolean;
  cursorTs: string | null;
  cursorId: string | null;
  limit: number;
}

/**
 * The company's side of applications. Row-level security keeps every read inside the company of the session and a department
 * manager inside the jobs assigned to them (migrations 001, 006). Moves and views go through app.change_application_stage and
 * app.record_application_view (migration 020); contact details only through app.unlock_contact (006).
 */
export class CompanyApplicationRepository extends BaseRepository {
  async jobVisible(jobId: string): Promise<boolean> {
    return (await this.maybeOne('SELECT 1 FROM app.jobs WHERE id = $1', [jobId])) !== null;
  }

  /** Newest first. Matching is not built yet, so no row has a score: "ranked" and "insufficient evidence" are empty. */
  applicants(f: ApplicantFilter): Promise<ApplicantRowColumns[]> {
    return this.many<ApplicantRowColumns>(
      `SELECT a.id AS application_id, c.full_name, c.city, a.method::text AS method, a.status::text AS status, a.submitted_at,
              (SELECT count(*)::int FROM app.screening_questions q WHERE q.job_id = a.job_id AND q.stage = 'application' AND q.required) AS required_total,
              (SELECT count(*)::int FROM app.application_answers x JOIN app.screening_questions q ON q.id = x.question_id
                WHERE x.application_id = a.id AND q.required) AS required_answered,
              EXISTS (SELECT 1 FROM app.voice_interviews v WHERE v.application_id = a.id) AS has_voice_interview,
              a.submitted_at::text AS sort_ts
         FROM app.applications a JOIN app.candidates c ON c.id = a.candidate_id
        WHERE a.job_id = $1 AND a.status <> 'draft'
          AND ($2::text IS NULL OR a.status::text = $2)
          AND (NOT $3::boolean OR NOT EXISTS (SELECT 1 FROM app.match_results m WHERE m.application_id = a.id))
          AND ($4::text IS NULL OR (a.submitted_at, a.id) < ($4::timestamptz, $5::uuid))
        ORDER BY a.submitted_at DESC, a.id DESC
        LIMIT $6`,
      [f.jobId, f.status, f.onlyPending, f.cursorTs, f.cursorId, f.limit],
    );
  }

  shortlist(jobId: string): Promise<ApplicantRowColumns[]> {
    return this.many<ApplicantRowColumns>(
      `SELECT a.id AS application_id, c.full_name, c.city, a.method::text AS method, a.status::text AS status, a.submitted_at,
              (SELECT count(*)::int FROM app.screening_questions q WHERE q.job_id = a.job_id AND q.stage = 'application' AND q.required) AS required_total,
              (SELECT count(*)::int FROM app.application_answers x JOIN app.screening_questions q ON q.id = x.question_id
                WHERE x.application_id = a.id AND q.required) AS required_answered,
              EXISTS (SELECT 1 FROM app.voice_interviews v WHERE v.application_id = a.id) AS has_voice_interview,
              a.submitted_at::text AS sort_ts
         FROM app.applications a JOIN app.candidates c ON c.id = a.candidate_id
        WHERE a.job_id = $1 AND a.status IN ('shortlisted','interview_scheduled','offer','hired')
        ORDER BY a.submitted_at ASC, a.id ASC`,
      [jobId],
    );
  }

  /** Each requirement of the job, with the candidate's own confirmation when it was an uncertain one (C6). */
  checks(applicationIds: string[]): Promise<CheckColumns[]> {
    return this.many<CheckColumns>(
      `SELECT a.id AS application_id, r.text, r.kind::text AS kind, r.is_uncertain, x.answer AS confirmed
         FROM app.applications a JOIN app.job_requirements r ON r.job_id = a.job_id
         LEFT JOIN app.application_requirement_answers x ON x.application_id = a.id AND x.requirement_id = r.id
        WHERE a.id = ANY($1::uuid[])
        ORDER BY a.id, r.kind, r.position, r.id`,
      [applicationIds],
    );
  }

  detail(id: string): Promise<DetailColumns | null> {
    return this.maybeOne<DetailColumns>(
      `SELECT a.id AS application_id, a.job_id, c.full_name, c.city, a.method::text AS method, a.status::text AS status, a.submitted_at,
              (SELECT count(*)::int FROM app.screening_questions q WHERE q.job_id = a.job_id AND q.stage = 'application' AND q.required) AS required_total,
              (SELECT count(*)::int FROM app.application_answers x JOIN app.screening_questions q ON q.id = x.question_id
                WHERE x.application_id = a.id AND q.required) AS required_answered,
              EXISTS (SELECT 1 FROM app.voice_interviews v WHERE v.application_id = a.id) AS has_voice_interview,
              a.submitted_at::text AS sort_ts, a.contact_unlocked_at, a.first_viewed_at
         FROM app.applications a JOIN app.candidates c ON c.id = a.candidate_id
        WHERE a.id = $1 AND a.status <> 'draft'`,
      [id],
    );
  }

  answers(id: string): Promise<AnswerColumns[]> {
    return this.many<AnswerColumns>(
      `SELECT x.question_id, q.prompt, q.qtype, x.answer
         FROM app.application_answers x JOIN app.screening_questions q ON q.id = x.question_id
        WHERE x.application_id = $1 ORDER BY q.position, q.id`,
      [id],
    );
  }

  history(id: string): Promise<HistoryColumns[]> {
    return this.many<HistoryColumns>(
      `SELECT from_status::text AS from_status, to_status::text AS to_status, changed_by_kind, reason_code, note, changed_at
         FROM app.application_status_history WHERE application_id = $1 ORDER BY changed_at, id`,
      [id],
    );
  }

  /** The candidate's facts, readable by a company the candidate applied to (row-level security, migration 001). */
  facts(id: string): Promise<FactColumns[]> {
    return this.many<FactColumns>(
      `SELECT f.id, f.fact_type::text AS fact_type, f.value, f.source::text AS source, f.source_excerpt, f.status::text AS status,
              f.fact_date::text AS fact_date
         FROM app.profile_facts f JOIN app.applications a ON a.candidate_id = f.candidate_id
        WHERE a.id = $1 ORDER BY f.fact_type, f.fact_date DESC NULLS LAST, f.id`,
      [id],
    );
  }

  recordView(id: string): Promise<void> {
    return this.exec('SELECT app.record_application_view($1)', [id]);
  }

  changeStage(id: string, to: string, reason: string | null, note: string | null): Promise<string> {
    return this.scalar<string>('SELECT app.change_application_stage($1, $2::app.application_status, $3, $4)::text AS v', [
      id,
      to,
      reason,
      note,
    ]);
  }

  unlockContact(id: string): Promise<{ phone_e164: string; email: string | null }> {
    return this.one('SELECT phone_e164, email::text AS email FROM app.unlock_contact($1)', [id], 'application_not_found');
  }

  /** jsonb {operation_id, to_status, moved, undo_expires_at, results[]} from app.bulk_change_stage (migration 022). */
  bulkChangeStage(ids: string[], to: string, reason: string | null, note: string | null): Promise<BulkResult> {
    return this.scalar<BulkResult>('SELECT app.bulk_change_stage($1::uuid[], $2::app.application_status, $3, $4) AS v', [
      ids,
      to,
      reason,
      note,
    ]);
  }

  undoBulkStage(operationId: string): Promise<UndoResult> {
    return this.scalar<UndoResult>('SELECT app.undo_bulk_stage($1) AS v', [operationId]);
  }

  rejectionReasons(): Promise<Array<{ code: string; label_ar: string }>> {
    return this.many('SELECT code, label_ar FROM app.rejection_reasons WHERE active ORDER BY position, code');
  }
}
