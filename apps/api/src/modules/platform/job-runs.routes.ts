import { z } from 'zod';
import { withSession } from '../../db/session.js';
import { BaseRepository } from '../../db/base-repository.js';
import { readQuery, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';

const JobRunsQuery = z
  .object({
    task: z
      .string()
      .regex(/^[a-z_]{3,60}$/)
      .optional(),
    failed: z.enum(['true', 'false']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

interface JobRunRow {
  id: string;
  task: string;
  started_at: Date | string;
  finished_at: Date | string | null;
  ok: boolean | null;
  result: unknown;
  error: string | null;
}

class JobRunRepository extends BaseRepository {
  /** Row-level security lets admins only read app.job_runs (migration 023). */
  recent(task: string | null, failedOnly: boolean, limit: number): Promise<JobRunRow[]> {
    return this.many<JobRunRow>(
      `SELECT id::text, task, started_at, finished_at, ok, result, error FROM app.job_runs
        WHERE ($1::text IS NULL OR task = $1) AND (NOT $2 OR ok IS NOT TRUE)
        ORDER BY started_at DESC, id DESC LIMIT $3`,
      [task, failedOnly, limit],
    );
  }
}

const iso = (v: Date | string | null) => (v === null ? null : new Date(v).toISOString());

/** GET /v1/admin/job-runs: what the scheduled jobs did (docs/phase-3/BATCH-7-SCHEDULED-JOBS.md). */
export function registerJobRunRoutes(app: Router, { db }: ModuleDeps): void {
  app.get('/admin/job-runs', async (c) => {
    const claims = requireActor(c, 'admin');
    const q = readQuery(c, JobRunsQuery);
    const rows = await withSession(db, claims, (tx) => new JobRunRepository(tx).recent(q.task ?? null, q.failed === 'true', q.limit));
    return c.json(rows.map((r) => ({ ...r, started_at: iso(r.started_at), finished_at: iso(r.finished_at) })));
  });
}
