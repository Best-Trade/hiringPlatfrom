import { BaseRepository } from '../../db/base-repository.js';

export interface ConsentRow {
  id: string;
  purpose: string;
  text_version: string;
  company_id: string | null;
  job_id: string | null;
  granted_at: Date | string;
  withdrawn_at: Date | string | null;
}

/** The candidate's own consents. The candidate always comes from the session (app.current_candidate()). */
export class ConsentRepository extends BaseRepository {
  mine(): Promise<ConsentRow[]> {
    return this.many<ConsentRow>(
      `SELECT id, purpose::text AS purpose, text_version, company_id, job_id, granted_at, withdrawn_at
         FROM app.consents WHERE candidate_id = app.current_candidate() ORDER BY granted_at DESC, id DESC`,
    );
  }

  async currentTextVersion(purpose: string): Promise<string | null> {
    return (await this.maybeOne<{ v: string | null }>('SELECT app.current_consent_version($1) AS v', [purpose]))?.v ?? null;
  }

  /** The active platform-wide consent for this purpose (no company, no job), if any. */
  activePlatformWide(purpose: string): Promise<ConsentRow | null> {
    return this.maybeOne<ConsentRow>(
      `SELECT id, purpose::text AS purpose, text_version, company_id, job_id, granted_at, withdrawn_at
         FROM app.consents
        WHERE candidate_id = app.current_candidate() AND purpose = $1
          AND company_id IS NULL AND job_id IS NULL AND withdrawn_at IS NULL`,
      [purpose],
    );
  }

  grant(purpose: string, textVersion: string): Promise<ConsentRow> {
    return this.one<ConsentRow>(
      `INSERT INTO app.consents(candidate_id, purpose, text_version) VALUES (app.current_candidate(), $1, $2)
       RETURNING id, purpose::text AS purpose, text_version, company_id, job_id, granted_at, withdrawn_at`,
      [purpose, textVersion],
      'internal_error',
    );
  }

  /** Withdraws an active consent; null when there is none with that id (already withdrawn, or not the candidate's). */
  withdraw(id: string): Promise<ConsentRow | null> {
    return this.maybeOne<ConsentRow>(
      `UPDATE app.consents SET withdrawn_at = now() WHERE id = $1 AND candidate_id = app.current_candidate() AND withdrawn_at IS NULL
       RETURNING id, purpose::text AS purpose, text_version, company_id, job_id, granted_at, withdrawn_at`,
      [id],
    );
  }

  async exists(id: string): Promise<boolean> {
    return (await this.maybeOne('SELECT 1 FROM app.consents WHERE id = $1 AND candidate_id = app.current_candidate()', [id])) !== null;
  }
}
