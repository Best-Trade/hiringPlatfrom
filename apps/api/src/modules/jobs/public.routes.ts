import { withSession } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { readQuery, type ModuleDeps } from '../../http/route-kit.js';
import { decodeCursor, encodeCursor } from '../../shared/cursor.js';
import { presentPublicJob } from '../../shared/presenters.js';
import type { Router } from '../../types.js';
import { jobPosting } from './job-posting.js';
import { PublicJobRepository, type PublicJobFilters } from './public-job.repository.js';
import { PublicJobsQuery } from './schemas.js';

/** GET /v1/public/jobs (listPublicJobs). Anyone may read it, so it runs with no caller context. */
export function registerPublicJobRoutes(app: Router, { db, webBaseUrl }: ModuleDeps): void {
  /** GET /v1/public/categories (listCategories): the 12 sectors in their order, focus first. */
  app.get('/public/categories', async (c) => c.json(await withSession(db, null, (tx) => new PublicJobRepository(tx).categories())));

  /**
   * GET /v1/public/jobs/:slug (getPublicJob). 410 when the job was published and is now closed or expired, 404 when it never was.
   * fit_hint stays null: this route is public (no token is read), and the hint needs the candidate's own data.
   */
  app.get('/public/jobs/:slug', async (c) => {
    const slug = c.req.param('slug');
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw fail('not_found');
    return c.json(
      await withSession(db, null, async (tx) => {
        const repo = new PublicJobRepository(tx);
        const row = await repo.bySlug(slug);
        if (row === null) throw fail((await repo.gone(slug)) ? 'job_gone' : 'not_found');
        return { ...presentPublicJob(row.id, row), job_posting_jsonld: jobPosting(row, `${webBaseUrl}/jobs/${row.slug}`), fit_hint: null };
      }),
    );
  });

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
