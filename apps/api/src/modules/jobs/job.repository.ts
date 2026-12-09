import { BaseRepository } from '../../db/base-repository.js';
import type { ScheduleColumns } from '../../shared/presenters.js';
import type { JobInput, JobStatus } from './schemas.js';

export interface JobRow extends ScheduleColumns {
  id: string;
  slug: string;
  status: string;
  category: string;
  job_title_id: string | null;
  title: string;
  description: string;
  city: string;
  area: string | null;
  employment_type: string;
  workplace: string;
  schedule_is_must: boolean;
  salary_min: number | null;
  salary_max: number | null;
  salary_basis: string | null;
  salary_structure: string;
  show_salary: boolean;
  confidential: boolean;
  track: string;
  shortlist_size: number;
  published_at: Date | string | null;
  requirements: Array<{ kind: string; text: string; weight: number; is_uncertain: boolean }>;
  screening_questions: Array<{ qtype: string; prompt: string; options: string[] | null; required: boolean }>;
  counts: Record<string, number>;
  review: { decision: string; reason_code: string | null; note: string | null; decided_at: string } | null;
}

// One statement for one job or a list: $1 = a job id or null, $2 = a status or null. Row-level security decides what is visible:
// the company of the token, and for a department manager only the jobs assigned to them.
const JOB_SELECT = `
  SELECT j.id, j.slug, j.status::text AS status, j.category::text AS category, j.job_title_id, j.title, j.description, j.city, j.area,
         j.employment_type::text AS employment_type, j.workplace::text AS workplace, j.work_days::int[] AS work_days,
         to_char(j.start_time, 'HH24:MI') AS start_time, to_char(j.end_time, 'HH24:MI') AS end_time, j.shift::text AS shift,
         j.weekly_hours::float8 AS weekly_hours, j.schedule_is_must, j.salary_min::float8 AS salary_min, j.salary_max::float8 AS salary_max,
         j.salary_basis::text AS salary_basis, j.salary_structure::text AS salary_structure, j.show_salary, j.confidential,
         j.track::text AS track, j.shortlist_size::int AS shortlist_size, j.published_at,
         (SELECT coalesce(json_agg(json_build_object('kind', r.kind, 'text', r.text, 'weight', r.weight::float8, 'is_uncertain', r.is_uncertain) ORDER BY r.position, r.id), '[]'::json)
            FROM app.job_requirements r WHERE r.job_id = j.id) AS requirements,
         (SELECT coalesce(json_agg(json_build_object('qtype', q.qtype, 'prompt', q.prompt, 'options', q.options, 'required', q.required)
                                   ORDER BY q.position, q.id), '[]'::json)
            FROM app.screening_questions q WHERE q.job_id = j.id AND q.stage = 'application') AS screening_questions,
         (SELECT coalesce(json_object_agg(x.s, x.n), '{}'::json)
            FROM (SELECT a.status::text AS s, count(*)::int AS n FROM app.applications a
                   WHERE a.job_id = j.id AND a.status <> 'draft' GROUP BY a.status) x) AS counts,
         (SELECT json_build_object('decision', v.decision, 'reason_code', v.reason_code, 'note', v.note, 'decided_at', v.created_at)
            FROM app.job_reviews v WHERE v.job_id = j.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS review
    FROM app.jobs j
   WHERE ($1::uuid IS NULL OR j.id = $1::uuid) AND ($2::text IS NULL OR j.status::text = $2)
   ORDER BY j.created_at DESC, j.id DESC`;

/** The job columns of JobInput, in the order of the $n placeholders below. */
function jobParams(j: JobInput): unknown[] {
  return [
    j.category,
    j.job_title_id ?? null,
    j.title,
    j.description,
    j.city,
    j.area ?? null,
    j.employment_type,
    j.workplace,
    j.schedule.work_days,
    j.schedule.start_time ?? null,
    j.schedule.end_time ?? null,
    j.schedule.shift,
    j.schedule.weekly_hours,
    j.schedule.is_must,
    j.salary.min,
    j.salary.max,
    j.salary.basis,
    j.salary.structure,
    j.salary.show_in_ad,
    j.confidential,
    j.track,
    j.shortlist_size,
  ];
}

/** The company's own jobs (company and department-manager views). */
export class JobRepository extends BaseRepository {
  list(status: JobStatus | null): Promise<JobRow[]> {
    return this.many<JobRow>(JOB_SELECT, [null, status]);
  }

  get(id: string): Promise<JobRow> {
    return this.one<JobRow>(JOB_SELECT, [id, null]);
  }

  /** Locks the job row for the rest of the transaction. */
  lockForUpdate(id: string): Promise<{ status: string; salary_at_interview: boolean }> {
    return this.one('SELECT status::text AS status, salary_at_interview FROM app.jobs WHERE id = $1 FOR UPDATE', [id]);
  }

  async insert(input: JobInput, slug: string): Promise<string> {
    const row = await this.one<{ id: string }>(
      `INSERT INTO app.jobs(company_id, slug, category, job_title_id, title, description, city, area, employment_type, workplace,
                            work_days, start_time, end_time, shift, weekly_hours, schedule_is_must, salary_min, salary_max,
                            salary_basis, salary_structure, show_salary, confidential, track, shortlist_size, status, created_by)
       VALUES (app.current_company(), $23, $1::app.job_category, $2, $3, $4, $5, $6, $7::app.employment_type, $8::app.workplace_type,
               $9::smallint[], $10::time, $11::time, $12::app.shift_type, $13, $14, $15, $16, $17::app.salary_basis,
               $18::app.salary_structure, $19, $20, $21::app.job_track, $22, 'draft', app.current_user_id())
       RETURNING id`,
      [...jobParams(input), slug],
      'internal_error',
    );
    return row.id;
  }

  update(id: string, input: JobInput): Promise<void> {
    return this.exec(
      `UPDATE app.jobs SET category = $2::app.job_category, job_title_id = $3, title = $4, description = $5, city = $6, area = $7,
              employment_type = $8::app.employment_type, workplace = $9::app.workplace_type, work_days = $10::smallint[],
              start_time = $11::time, end_time = $12::time, shift = $13::app.shift_type, weekly_hours = $14, schedule_is_must = $15,
              salary_min = $16, salary_max = $17, salary_basis = $18::app.salary_basis, salary_structure = $19::app.salary_structure,
              show_salary = $20, confidential = $21, track = $22::app.job_track, shortlist_size = $23
        WHERE id = $1`,
      [id, ...jobParams(input)],
    );
  }

  /** Replaces the requirements and application-stage questions with the input's, keeping their order. */
  async replaceChildren(id: string, input: JobInput): Promise<void> {
    await this.exec('DELETE FROM app.job_requirements WHERE job_id = $1', [id]);
    await this.exec(`DELETE FROM app.screening_questions WHERE job_id = $1 AND stage = 'application'`, [id]);
    await this.exec(
      `INSERT INTO app.job_requirements(job_id, company_id, kind, text, weight, is_uncertain, position)
       SELECT $1, app.current_company(), (r->>'kind')::app.requirement_kind, r->>'text', (r->>'weight')::numeric, (r->>'is_uncertain')::boolean,
              (t.ord - 1)::smallint
         FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(r, ord)`,
      [id, JSON.stringify(input.requirements)],
    );
    await this.exec(
      `INSERT INTO app.screening_questions(job_id, company_id, stage, qtype, prompt, options, required, position)
       SELECT $1, app.current_company(), 'application', q->>'qtype', q->>'prompt', q->'options', (q->>'required')::boolean, (t.ord - 1)::smallint
         FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(q, ord)`,
      [id, JSON.stringify(input.screening_questions)],
    );
  }

  sendToReview(id: string): Promise<void> {
    return this.exec(`UPDATE app.jobs SET status = 'pending_review' WHERE id = $1`, [id]);
  }

  /** app.close_job checks the role and the company again, answers the open applications and writes the audit row. */
  close(id: string): Promise<number> {
    return this.scalar<number>('SELECT app.close_job($1) AS v', [id]);
  }
}
