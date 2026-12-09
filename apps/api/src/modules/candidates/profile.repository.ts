import { BaseRepository } from '../../db/base-repository.js';
import type { ProfileUpdate } from './profile.schemas.js';

export interface ProfileRow {
  id: string;
  full_name: string;
  phone_e164: string;
  phone_verified_at: Date | string | null;
  email: string | null;
  city: string | null;
  area: string | null;
  job_search_status: string | null;
  data_updated_at: Date | string;
  needs_refresh: boolean;
}

export interface FactRow {
  id: string;
  fact_type: string;
  value: Record<string, unknown>;
  source: string;
  source_excerpt: string | null;
  status: string;
  fact_date: string | null;
}

const FACT_COLUMNS = `id, fact_type::text AS fact_type, value, source::text AS source, source_excerpt, status::text AS status,
                      to_char(fact_date, 'YYYY-MM-DD') AS fact_date`;

/** The candidate's own profile. Row-level security keeps every query to the candidate in the token (migration 006). */
export class ProfileRepository extends BaseRepository {
  profile(): Promise<ProfileRow> {
    return this.one<ProfileRow>(
      // phone and email are closed to app_user by column (migration 006); app.my_contact() returns the caller's own
      `SELECT c.id, c.full_name, m.phone_e164, c.phone_verified_at, m.email::text AS email, c.city, c.area, c.job_search_status,
              c.data_updated_at, c.data_updated_at < now() - interval '6 months' AS needs_refresh
         FROM app.candidates c CROSS JOIN app.my_contact() m WHERE c.id = app.current_candidate()`,
      [],
      'candidate_not_found',
    );
  }

  facts(): Promise<FactRow[]> {
    return this.many<FactRow>(
      `SELECT ${FACT_COLUMNS} FROM app.profile_facts WHERE candidate_id = app.current_candidate() ORDER BY fact_type, created_at`,
    );
  }

  /** Each field changes only when given (the flag), so a field left out keeps its value. */
  async update(u: ProfileUpdate): Promise<void> {
    await this.exec(
      `UPDATE app.candidates
          SET full_name = CASE WHEN $1 THEN $2 ELSE full_name END,
              city = CASE WHEN $3 THEN $4 ELSE city END,
              area = CASE WHEN $5 THEN $6 ELSE area END,
              job_search_status = CASE WHEN $7 THEN $8 ELSE job_search_status END,
              data_updated_at = now()
        WHERE id = app.current_candidate()`,
      [
        u.full_name !== undefined,
        u.full_name ?? null,
        u.city !== undefined,
        u.city ?? null,
        u.area !== undefined,
        u.area ?? null,
        u.job_search_status !== undefined,
        u.job_search_status ?? null,
      ],
    );
    // email cannot appear in an expression (no SELECT on the column), so it is set on its own
    if (u.email !== undefined) await this.exec('UPDATE app.candidates SET email = $1 WHERE id = app.current_candidate()', [u.email]);
  }

  fact(id: string): Promise<FactRow> {
    return this.one<FactRow>(
      `SELECT ${FACT_COLUMNS} FROM app.profile_facts WHERE id = $1 AND candidate_id = app.current_candidate() FOR UPDATE`,
      [id],
      'fact_not_found',
    );
  }

  setFact(id: string, status: string, value: Record<string, unknown> | null): Promise<FactRow> {
    return this.one<FactRow>(
      `UPDATE app.profile_facts SET status = $2::app.fact_status, value = coalesce($3::jsonb, value)
        WHERE id = $1 AND candidate_id = app.current_candidate()
        RETURNING ${FACT_COLUMNS}`,
      [id, status, value === null ? null : JSON.stringify(value)],
      'fact_not_found',
    );
  }

  deleteFact(id: string): Promise<FactRow> {
    return this.one<FactRow>(
      `DELETE FROM app.profile_facts WHERE id = $1 AND candidate_id = app.current_candidate() RETURNING ${FACT_COLUMNS}`,
      [id],
      'fact_not_found',
    );
  }

  async touch(): Promise<void> {
    await this.exec('UPDATE app.candidates SET data_updated_at = now() WHERE id = app.current_candidate()');
  }
}
