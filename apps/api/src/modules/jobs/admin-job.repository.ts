import { BaseRepository } from '../../db/base-repository.js';
import type { ScheduleColumns } from '../../shared/presenters.js';

export interface ReviewQueueRow extends Omit<ScheduleColumns, 'shift'> {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  city: string;
  employment_type: string;
  workplace: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_basis: string | null;
  show_salary: boolean;
  confidential: boolean;
  company_id: string;
  company_name: string;
  company_status: string;
  company_verification: string;
  submitted_at: Date | string;
  must_count: number;
  requirements: Array<{ kind: string; text: string }>;
  times_returned: number;
}

/** The admin's view of jobs across companies (the admin role is checked by withSession and again by app.review_job). */
export class AdminJobRepository extends BaseRepository {
  reviewQueue(): Promise<ReviewQueueRow[]> {
    return this.many<ReviewQueueRow>(
      `SELECT j.id, j.slug, j.title, j.description, j.category::text AS category, j.city, j.employment_type::text AS employment_type,
              j.workplace::text AS workplace, j.work_days::int[] AS work_days, to_char(j.start_time, 'HH24:MI') AS start_time,
              to_char(j.end_time, 'HH24:MI') AS end_time, j.weekly_hours::float8 AS weekly_hours, j.salary_min::float8 AS salary_min,
              j.salary_max::float8 AS salary_max, j.salary_basis::text AS salary_basis, j.show_salary, j.confidential,
              co.id AS company_id, co.name AS company_name, co.status::text AS company_status,
              co.verification::text AS company_verification,
              -- when it entered review: the last time a company action sent it there, else its last update
              coalesce((SELECT max(a.at) FROM app.audit_log a
                         WHERE a.entity_type = 'job' AND a.entity_id = j.id AND a.action IN ('job.submit', 'job.update')), j.updated_at) AS submitted_at,
              (SELECT count(*)::int FROM app.job_requirements r WHERE r.job_id = j.id AND r.kind = 'must') AS must_count,
              (SELECT coalesce(json_agg(json_build_object('kind', r.kind, 'text', r.text) ORDER BY r.position, r.id), '[]'::json)
                 FROM app.job_requirements r WHERE r.job_id = j.id) AS requirements,
              (SELECT count(*)::int FROM app.job_reviews v WHERE v.job_id = j.id AND v.decision = 'return_to_company') AS times_returned
         FROM app.jobs j JOIN app.companies co ON co.id = j.company_id
        WHERE j.status = 'pending_review'
        ORDER BY submitted_at, j.id`,
    );
  }

  review(id: string, decision: string, reasonCode: string | null, note: string | null): Promise<void> {
    return this.exec('SELECT app.review_job($1, $2, $3, $4)', [id, decision, reasonCode, note]);
  }

  statusOf(id: string): Promise<{ id: string; status: string; published_at: Date | string | null } | null> {
    return this.maybeOne('SELECT id, status::text AS status, published_at FROM app.jobs WHERE id = $1', [id]);
  }
}
