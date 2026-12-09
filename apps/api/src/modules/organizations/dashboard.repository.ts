import { BaseRepository } from '../../db/base-repository.js';

export interface DashboardRow {
  time_to_qualified_shortlist_days: number | null;
  baseline_time_to_shortlist_days: number | null;
  attended: number;
  no_show: number;
  retained: number;
  outcomes: number;
  new_applications: number;
  interviews_to_mark: number;
  hide_events_to_answer: number;
  jobs_expiring_soon: number;
}

export interface DashboardJobRow {
  id: string;
  title: string;
  status: string;
  applications: number;
  new_applications: number;
  shortlisted: number;
}

/**
 * The company dashboard, computed from what actually happened (row-level security keeps it to the caller's company).
 * Windows: the last 90 days for times and attendance; every submitted 90-day check for retention.
 */
export class DashboardRepository extends BaseRepository {
  summary(): Promise<DashboardRow> {
    return this.one<DashboardRow>(
      `SELECT
         (SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM f.first_at - a.submitted_at) / 86400))::numeric, 1)::float8
            FROM app.applications a
            JOIN LATERAL (SELECT min(h.changed_at) AS first_at FROM app.application_status_history h
                           WHERE h.application_id = a.id AND h.to_status = 'shortlisted') f ON f.first_at IS NOT NULL
           WHERE a.company_id = app.current_company() AND f.first_at > now() - interval '90 days') AS time_to_qualified_shortlist_days,
         (SELECT round(avg(b.days_to_shortlist), 1)::float8 FROM app.baseline_measures b
           WHERE b.company_id = app.current_company()) AS baseline_time_to_shortlist_days,
         (SELECT count(*)::int FROM app.interviews i WHERE i.company_id = app.current_company() AND i.status = 'attended'
             AND upper(i.scheduled_slot) > now() - interval '90 days') AS attended,
         (SELECT count(*)::int FROM app.interviews i WHERE i.company_id = app.current_company() AND i.status = 'no_show'
             AND upper(i.scheduled_slot) > now() - interval '90 days') AS no_show,
         (SELECT count(*) FILTER (WHERE h.still_employed)::int FROM app.hire_outcomes h
           WHERE h.company_id = app.current_company() AND h.submitted_at IS NOT NULL) AS retained,
         (SELECT count(*)::int FROM app.hire_outcomes h WHERE h.company_id = app.current_company() AND h.submitted_at IS NOT NULL) AS outcomes,
         (SELECT count(*)::int FROM app.applications a WHERE a.company_id = app.current_company() AND a.status = 'submitted') AS new_applications,
         (SELECT count(*)::int FROM app.interviews i WHERE i.company_id = app.current_company() AND i.status = 'confirmed'
             AND upper(i.scheduled_slot) < now()) AS interviews_to_mark,
         (SELECT count(*)::int FROM app.job_hide_events e WHERE e.company_id = app.current_company()
             AND e.responded_at IS NULL AND e.decision IS NULL) AS hide_events_to_answer,
         (SELECT count(*)::int FROM app.jobs j WHERE j.company_id = app.current_company() AND j.status = 'published'
             AND j.expires_at BETWEEN now() AND now() + interval '7 days') AS jobs_expiring_soon`,
    );
  }

  jobs(): Promise<DashboardJobRow[]> {
    return this.many<DashboardJobRow>(
      `SELECT j.id, j.title, j.status::text AS status,
              count(a.id) FILTER (WHERE a.status <> 'draft')::int AS applications,
              count(a.id) FILTER (WHERE a.status = 'submitted')::int AS new_applications,
              count(a.id) FILTER (WHERE a.status IN ('shortlisted','interview_scheduled','offer','hired'))::int AS shortlisted
         FROM app.jobs j LEFT JOIN app.applications a ON a.job_id = j.id
        WHERE j.company_id = app.current_company() AND j.status IN ('published','paused','pending_review','hidden')
        GROUP BY j.id ORDER BY j.published_at DESC NULLS LAST, j.id
        LIMIT 50`,
    );
  }
}
