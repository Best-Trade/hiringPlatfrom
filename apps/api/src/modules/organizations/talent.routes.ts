import { z } from 'zod';
import { BaseRepository } from '../../db/base-repository.js';
import { withSession, type Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { idParam, readBody, readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import { StaffAccess } from '../../shared/staff-access.js';
import type { Ctx, Router } from '../../types.js';
import { AuditLog } from '../platform/index.js';

const PURPOSE = 'company_talent_pool';
const ListQuery = z.object({ q: z.string().trim().max(100).optional(), folder: z.string().trim().max(60).optional() }).strict();
const Update = z.object({ folder: z.string().trim().max(60).nullish(), rating: z.number().int().min(1).max(5).nullish() }).strict();

interface EntryRow {
  id: string;
  candidate_name: string;
  city: string | null;
  folder: string | null;
  rating: number | null;
  last_job: string | null;
  last_status: string | null;
  last_applied_at: Date | string | null;
  added_at: Date | string;
  needs_update: boolean;
}

/**
 * A company's talent pool. The database refuses an entry without the candidate's live consent for that company, and removes
 * it when the consent is withdrawn (migration 001); row-level security keeps each company to its own.
 */
class TalentRepository extends BaseRepository {
  async enabled(): Promise<boolean> {
    const row = await this.maybeOne<{ v: boolean }>(
      `SELECT p.talent_pool_enabled AS v FROM app.company_subscriptions s JOIN app.plans p ON p.code = s.plan_code
        WHERE s.company_id = app.current_company()`,
    );
    return row?.v === true;
  }

  entries(q: string | null, folder: string | null): Promise<EntryRow[]> {
    return this.many<EntryRow>(
      `SELECT e.id, c.full_name AS candidate_name, c.city, e.folder, e.internal_rating AS rating, e.added_at,
              c.data_updated_at < now() - interval '6 months' AS needs_update,
              a.title AS last_job, a.status AS last_status, a.submitted_at AS last_applied_at
         FROM app.talent_pool_entries e
         JOIN app.candidates c ON c.id = e.candidate_id
         LEFT JOIN LATERAL (SELECT j.title, x.status::text AS status, x.submitted_at
                              FROM app.applications x JOIN app.jobs j ON j.id = x.job_id
                             WHERE x.candidate_id = e.candidate_id AND x.company_id = e.company_id
                             ORDER BY x.submitted_at DESC NULLS LAST LIMIT 1) a ON true
        WHERE e.company_id = app.current_company()
          AND ($1::text IS NULL OR strpos(lower(c.full_name || ' ' || coalesce(a.title, '') || ' ' || coalesce(c.city, '')), lower($1)) > 0)
          AND ($2::text IS NULL OR e.folder = $2)
        ORDER BY e.added_at DESC, e.id LIMIT 200`,
      [q, folder],
    );
  }

  folders() {
    return this.many<{ folder: string; n: number }>(
      `SELECT folder, count(*)::int AS n FROM app.talent_pool_entries
        WHERE company_id = app.current_company() AND folder IS NOT NULL GROUP BY folder ORDER BY folder`,
    );
  }

  /** The applicant, and their live consent for this company if they gave one. */
  applicant(applicationId: string) {
    return this.one<{ candidate_id: string; consent_id: string | null }>(
      `SELECT a.candidate_id,
              (SELECT k.id FROM app.consents k WHERE k.candidate_id = a.candidate_id AND k.company_id = a.company_id
                  AND k.purpose = '${PURPOSE}' AND k.withdrawn_at IS NULL LIMIT 1) AS consent_id
         FROM app.applications a WHERE a.id = $1`,
      [applicationId],
      'application_not_found',
    );
  }

  add(candidateId: string, consentId: string): Promise<{ id: string }> {
    return this.one<{ id: string }>(
      `INSERT INTO app.talent_pool_entries(company_id, candidate_id, consent_id, added_by, retain_until)
       VALUES (app.current_company(), $1, $2, app.current_user_id(), current_date + 365)
       ON CONFLICT (company_id, candidate_id) DO UPDATE SET consent_id = EXCLUDED.consent_id
       RETURNING id`,
      [candidateId, consentId],
      'internal_error',
    );
  }

  async update(id: string, folder: string | null | undefined, rating: number | null | undefined): Promise<void> {
    await this.one(
      `UPDATE app.talent_pool_entries
          SET folder = CASE WHEN $2 THEN $3 ELSE folder END, internal_rating = CASE WHEN $4 THEN $5 ELSE internal_rating END
        WHERE id = $1 AND company_id = app.current_company() RETURNING id`,
      [id, folder !== undefined, folder || null, rating !== undefined, rating ?? null],
    );
  }

  async remove(id: string): Promise<void> {
    await this.one('DELETE FROM app.talent_pool_entries WHERE id = $1 AND company_id = app.current_company() RETURNING id', [id]);
  }
}

/** The candidate's side: may this one company, that they applied to, keep them? */
class PoolConsentRepository extends BaseRepository {
  async offer(applicationId: string) {
    return this.one<{ company_id: string; text_version: string | null; body_ar: string | null; granted: boolean }>(
      `SELECT a.company_id, t.version AS text_version, t.body_ar,
              EXISTS (SELECT 1 FROM app.consents k WHERE k.candidate_id = a.candidate_id AND k.company_id = a.company_id
                        AND k.purpose = '${PURPOSE}' AND k.withdrawn_at IS NULL) AS granted
         FROM app.applications a
         LEFT JOIN LATERAL (SELECT version, body_ar FROM app.consent_texts WHERE purpose = '${PURPOSE}' AND published_at <= now()
                             ORDER BY published_at DESC, version DESC LIMIT 1) t ON true
        WHERE a.id = $1 AND a.candidate_id = app.current_candidate()`,
      [applicationId],
      'application_not_found',
    );
  }

  async grant(companyId: string, version: string): Promise<void> {
    await this.exec(
      `INSERT INTO app.consents(candidate_id, purpose, text_version, company_id)
       VALUES (app.current_candidate(), '${PURPOSE}', $1, $2)`,
      [version, companyId],
    );
  }
}

export function registerTalentRoutes(app: Router, { db }: ModuleDeps): void {
  const asHiring = <T>(c: Ctx, work: (repo: TalentRepository, tx: Tx) => Promise<T>) => {
    const claims = requireActor(c, 'staff');
    return withSession(db, claims, async (tx) => {
      await new StaffAccess(tx).require('company_owner', 'recruiter');
      const repo = new TalentRepository(tx);
      if (!(await repo.enabled())) throw fail('talent_pool_not_in_plan');
      return work(repo, tx);
    });
  };

  app.get('/company/talent-pool', async (c) => {
    const { q, folder } = readQuery(c, ListQuery);
    const out = await asHiring(c, async (repo) => ({
      items: await repo.entries(q || null, folder || null),
      folders: await repo.folders(),
    }));
    return c.json({
      items: out.items.map((e) => ({
        ...e,
        added_at: new Date(e.added_at).toISOString(),
        last_applied_at: e.last_applied_at === null ? null : new Date(e.last_applied_at).toISOString(),
      })),
      folders: out.folders.map((f) => ({ name: f.folder, count: f.n })),
    });
  });

  /** Saves an applicant to the pool; only if they agreed. */
  app.post('/company/applications/:id/talent-pool', async (c) => {
    const id = idParam(c);
    const entry = await asHiring(c, async (repo, tx) => {
      const a = await repo.applicant(id);
      if (!a.consent_id) throw fail('talent_pool_consent_missing');
      const made = await repo.add(a.candidate_id, a.consent_id);
      await new AuditLog(tx).staffAction('talent_pool.add', 'talent_pool_entry', made.id);
      return made;
    });
    return c.json(entry, 201);
  });

  app.patch('/company/talent-pool/:id', async (c) => {
    const id = idParam(c);
    const body = await readBody(c, Update);
    await asHiring(c, (repo) => repo.update(id, body.folder, body.rating));
    return c.json({ id });
  });

  app.delete('/company/talent-pool/:id', async (c) => {
    const id = idParam(c);
    await asHiring(c, (repo) => repo.remove(id));
    return c.body(null, 204);
  });

  app.get('/me/applications/:id/talent-pool', async (c) => {
    const claims = requireActor(c, 'candidate');
    const id = idParam(c);
    const o = await withSession(db, claims, (tx) => new PoolConsentRepository(tx).offer(id));
    return c.json({ granted: o.granted, text_version: o.text_version, body_ar: o.body_ar });
  });

  app.post('/me/applications/:id/talent-pool', async (c) => {
    const claims = requireActor(c, 'candidate');
    const id = idParam(c);
    const { text_version } = await readBody(c, z.object({ text_version: z.string().min(1).max(50) }).strict());
    await withSession(db, claims, async (tx) => {
      const repo = new PoolConsentRepository(tx);
      const o = await repo.offer(id);
      // Agreement is to the wording in force, exactly as shown.
      if (!o.text_version || o.text_version !== text_version) throw fail('consent_text_not_current');
      if (!o.granted) await repo.grant(o.company_id, o.text_version);
    });
    return c.body(null, 204);
  });
}
