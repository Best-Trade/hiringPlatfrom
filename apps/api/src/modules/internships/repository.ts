import { BaseRepository } from '../../db/base-repository.js';
import type { InternshipInput, LearningPlan, ProgramInput } from './schemas.js';

const INTERNSHIP = `id, program_id, category::text AS category, title, description, city, workplace::text AS workplace, hours_per_week,
  to_char(starts_on, 'YYYY-MM-DD') AS starts_on, weeks, seats, stipend_monthly::float8 AS stipend_monthly,
  stipend_basis::text AS stipend_basis, stipend_method::text AS stipend_method, mentor_staff_id,
  mentor_hours_per_week::float8 AS mentor_hours_per_week, mentor_background, entry_task, entry_task_minutes,
  status::text AS status, published_at`;
const PROGRAM = `id, slug, title, category::text AS category, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, weeks, max_companies,
  max_interns, shared_session, status::text AS status`;

export interface InternshipRow {
  id: string;
  published_at: Date | string | null;
  [k: string]: unknown;
}

const values = (i: InternshipInput) => [
  i.program_id ?? null,
  i.category,
  i.title,
  i.description,
  i.city || null,
  i.workplace,
  i.hours_per_week,
  i.starts_on,
  i.weeks,
  i.seats,
  i.stipend_monthly,
  i.stipend_basis,
  i.stipend_method,
  i.mentor_staff_id,
  i.mentor_hours_per_week,
  i.mentor_background,
  i.entry_task,
  i.entry_task_minutes,
];

/** Internships and programs (migration 003). Row-level security keeps a company to its own; publishing is checked by a trigger. */
export class InternshipRepository extends BaseRepository {
  list(): Promise<InternshipRow[]> {
    return this.many<InternshipRow>(`SELECT ${INTERNSHIP} FROM app.internships ORDER BY created_at DESC LIMIT 100`);
  }

  one_(id: string): Promise<InternshipRow> {
    return this.one<InternshipRow>(`SELECT ${INTERNSHIP} FROM app.internships WHERE id = $1`, [id], 'internship_not_found');
  }

  create(i: InternshipInput): Promise<InternshipRow> {
    return this.one<InternshipRow>(
      `INSERT INTO app.internships(company_id, program_id, category, title, description, city, workplace, hours_per_week, starts_on,
              weeks, seats, stipend_monthly, stipend_basis, stipend_method, mentor_staff_id, mentor_hours_per_week,
              mentor_background, entry_task, entry_task_minutes, created_by)
       VALUES (app.current_company(), $1, $2::app.job_category, $3, $4, $5, $6::app.workplace_type, $7, $8, $9, $10, $11,
               $12::app.salary_basis, $13::app.stipend_method, $14, $15, $16, $17, $18, app.current_user_id())
       RETURNING ${INTERNSHIP}`,
      values(i),
      'internal_error',
    );
  }

  update(id: string, i: InternshipInput): Promise<InternshipRow> {
    return this.one<InternshipRow>(
      `UPDATE app.internships SET program_id = $2, category = $3::app.job_category, title = $4, description = $5, city = $6,
              workplace = $7::app.workplace_type, hours_per_week = $8, starts_on = $9, weeks = $10, seats = $11, stipend_monthly = $12,
              stipend_basis = $13::app.salary_basis, stipend_method = $14::app.stipend_method, mentor_staff_id = $15,
              mentor_hours_per_week = $16, mentor_background = $17, entry_task = $18, entry_task_minutes = $19
        WHERE id = $1 AND status = 'draft'
        RETURNING ${INTERNSHIP}`,
      [id, ...values(i)],
      'internship_not_editable',
    );
  }

  plan(id: string) {
    return this.many(
      'SELECT id, week_from, week_to, title, deliverable FROM app.internship_outcomes WHERE internship_id = $1 ORDER BY week_from, title',
      [id],
    );
  }

  async replacePlan(id: string, plan: LearningPlan): Promise<void> {
    await this.exec('DELETE FROM app.internship_outcomes WHERE internship_id = $1', [id]);
    for (const o of plan) {
      await this.exec(
        `INSERT INTO app.internship_outcomes(internship_id, company_id, week_from, week_to, title, deliverable)
         VALUES ($1, app.current_company(), $2, $3, $4, $5)`,
        [id, o.week_from, o.week_to, o.title, o.deliverable],
      );
    }
  }

  /** The trigger checks everything the spec lists and raises the matching code. */
  publish(id: string): Promise<InternshipRow> {
    return this.one<InternshipRow>(
      `UPDATE app.internships SET company_commitment_at = coalesce(company_commitment_at, now()), status = 'published'
        WHERE id = $1 AND status = 'draft' RETURNING ${INTERNSHIP}`,
      [id],
      'internship_not_editable',
    );
  }

  mentors() {
    return this.many<{ id: string; full_name: string }>(
      `SELECT id, full_name FROM app.staff_users WHERE company_id = app.current_company() AND status = 'active' ORDER BY full_name`,
    );
  }

  /** Programs a company can join, or (for the public) the open ones once internships are launched. */
  programs() {
    return this.many(`SELECT ${PROGRAM} FROM app.internship_programs WHERE status = 'recruiting' ORDER BY starts_on, title`);
  }

  async launched(): Promise<boolean> {
    return this.scalar<boolean>('SELECT app.internships_launched() AS v');
  }

  publicList(program: string | null, category: string | null) {
    return this.many(
      `SELECT id, program_slug, program_title, category::text AS category, title, city, workplace::text AS workplace, hours_per_week,
              to_char(starts_on, 'YYYY-MM-DD') AS starts_on, weeks, stipend_monthly::float8 AS stipend_monthly,
              stipend_basis::text AS stipend_basis, stipend_total::float8 AS stipend_total, seats_left, company_name,
              entry_task_minutes
         FROM app.public_internship_list()
        WHERE ($1::text IS NULL OR program_slug = $1) AND ($2::text IS NULL OR category::text = $2)
        ORDER BY starts_on, title LIMIT 100`,
      [program, category],
    );
  }

  createProgram(p: ProgramInput): Promise<{ id: string }> {
    return this.one<{ id: string }>(
      `INSERT INTO app.internship_programs(slug, title, category, starts_on, weeks, max_companies, max_interns, shared_session, status)
       VALUES ($1, $2, $3::app.job_category, $4, $5, $6, $7, $8, $9::app.program_status) RETURNING id`,
      [p.slug, p.title, p.category, p.starts_on, p.weeks, p.max_companies, p.max_interns, p.shared_session || null, p.status],
      'internal_error',
    );
  }
}
