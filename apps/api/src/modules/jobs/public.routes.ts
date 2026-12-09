import { withSession } from '../../db/session.js';
import { readQuery, type ModuleDeps } from '../../http/route-kit.js';
import { decodeCursor, encodeCursor } from '../../shared/cursor.js';
import { presentPublicJob } from '../../shared/presenters.js';
import type { Router } from '../../types.js';
import { PublicJobRepository, type PublicJobFilters } from './public-job.repository.js';
import { PublicJobsQuery } from './schemas.js';

/** GET /v1/public/jobs (listPublicJobs). Anyone may read it, so it runs with no caller context. */
export function registerPublicJobRoutes(app: Router, { db }: ModuleDeps): void {
  app.get('/public/jobs', async (c) => {
    const q = readQuery(c, PublicJobsQuery);
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const filters: PublicJobFilters = [q.q ?? null, q.category ?? null, q.city ?? null, q.employment_type ?? null, q.workplace ?? null];
    return c.json(
      await withSession(db, null, async (tx) => {
        const repo = new PublicJobRepository(tx);
        // One more row than asked for tells us whether there is a next page.
        const rows = await repo.page(filters, after, q.limit + 1);
        const facets = await repo.facets(filters);
        const page = rows.slice(0, q.limit);
        const last = page[page.length - 1];
        return {
          items: page.map((r) => presentPublicJob(r.id, r)),
          facets,
          next_cursor: rows.length > q.limit && last ? encodeCursor(last.cursor_ts, last.id) : null,
        };
      }),
    );
  });
}
