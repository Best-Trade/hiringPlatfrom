/**
 * JSON shapes that several modules answer with. Rows come from SQL that already formats times as HH:MM and numbers as float8.
 */

export interface ScheduleColumns {
  work_days: number[];
  shift: string;
  start_time: string | null;
  end_time: string | null;
  weekly_hours: number | null;
}

/** The spec's Schedule: times only when both are set, weekly hours only when known. `is_must` only where the caller has it. */
export function presentSchedule(r: ScheduleColumns, extra: { is_must?: boolean } = {}): Record<string, unknown> {
  const schedule: Record<string, unknown> = { work_days: r.work_days, shift: r.shift, ...extra };
  if (r.start_time && r.end_time) {
    schedule.start_time = r.start_time;
    schedule.end_time = r.end_time;
  }
  if (r.weekly_hours !== null) schedule.weekly_hours = r.weekly_hours;
  return schedule;
}

/** Columns of app.public_job_list() and app.my_applications() that make up a public job card. */
export interface PublicJobColumns extends ScheduleColumns {
  slug: string;
  title: string;
  description: string;
  category: string;
  city: string;
  area: string | null;
  employment_type: string;
  workplace: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_basis: string | null;
  company_name: string | null;
  industry: string | null;
  published_at: Date | string | null;
  expires_at: Date | string | null;
  avg_response_days: number | null;
}

/** The spec's PublicJob. The salary is null when the company hid it; the company name is null when the job is confidential. */
export function presentPublicJob(id: string, r: PublicJobColumns) {
  return {
    id,
    slug: r.slug,
    title: r.title,
    description: r.description,
    category: r.category,
    city: r.city,
    area: r.area,
    employment_type: r.employment_type,
    workplace: r.workplace,
    schedule: presentSchedule(r),
    salary: r.salary_min === null ? null : { min: r.salary_min, max: r.salary_max, basis: r.salary_basis },
    company_name: r.company_name,
    industry: r.industry,
    published_at: r.published_at,
    expires_at: r.expires_at,
    typical_response_days: r.avg_response_days,
  };
}

