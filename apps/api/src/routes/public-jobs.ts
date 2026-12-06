import { z } from 'zod';
import { withSession, type Db } from '../db/session.js';
import { HttpError } from '../errors.js';
import type { Router } from '../types.js';

// The five filter conditions are written out in each query on purpose: SQL is never assembled from pieces (lint rule).
// GET /v1/public/jobs (spec: listPublicJobs). Anyone may read it, so it runs with no caller context and reads only through
// app.public_job_list(), which already hides unpublished, expired and inactive-company jobs, the salary when the company
// chose to hide it, and the company name when the job is confidential.

const CATEGORIES = ['social_media', 'content', 'design', 'performance_marketing', 'ai_automation', 'marketing', 'admin_secretarial', 'office_management', 'human_resources', 'accounting', 'sales', 'customer_service'] as const;
const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'freelance', 'internship'] as const;
const WORKPLACES = ['onsite', 'remote', 'hybrid'] as const;

const text = z.string().trim().min(1).max(100);
const Query = z.object({
  q: text.optional(),
  category: z.enum(CATEGORIES).optional(),
  city: text.optional(),
  employment_type: z.enum(EMPLOYMENT_TYPES).optional(),
  workplace: z.enum(WORKPLACES).optional(),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

interface Row {
  id: string; slug: string; title: string; description: string; category: string; city: string; area: string | null;
  employment_type: string; workplace: string; work_days: number[]; start_time: string | null; end_time: string | null;
  shift: string; weekly_hours: number | null; salary_min: number | null; salary_max: number | null; salary_basis: string | null;
  company_name: string | null; industry: string | null; published_at: Date | string; expires_at: Date | string | null;
  avg_response_days: number | null; cursor_ts: string;
}

const badCursor = () => new HttpError(400, 'bad_request', 'الطلب مش صح.');

function decodeCursor(raw: string): { ts: string; id: string } {
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { p?: unknown; i?: unknown };
    const parsed = z.object({ p: z.string().max(40), i: z.string().uuid() }).parse(v);
    return { ts: parsed.p, id: parsed.i };
  } catch {
    throw badCursor();
  }
}
const encodeCursor = (ts: string, id: string): string => Buffer.from(JSON.stringify({ p: ts, i: id })).toString('base64url');

function toJob(r: Row) {
  const schedule: Record<string, unknown> = { work_days: r.work_days, shift: r.shift };
  if (r.start_time && r.end_time) { schedule.start_time = r.start_time; schedule.end_time = r.end_time; }
  if (r.weekly_hours !== null) schedule.weekly_hours = r.weekly_hours;
  return {
    id: r.id, slug: r.slug, title: r.title, description: r.description, category: r.category, city: r.city, area: r.area,
    employment_type: r.employment_type, workplace: r.workplace, schedule,
    salary: r.salary_min === null ? null : { min: r.salary_min, max: r.salary_max, basis: r.salary_basis },
    company_name: r.company_name, industry: r.industry, published_at: r.published_at, expires_at: r.expires_at,
    typical_response_days: r.avg_response_days,
  };
}

export function registerPublicJobRoutes(app: Router, db: Db): void {
  app.get('/public/jobs', async (c) => {
    const q = Query.parse(c.req.query());
    const cur = q.cursor ? decodeCursor(q.cursor) : null;
    const filters = [q.q ?? null, q.category ?? null, q.city ?? null, q.employment_type ?? null, q.workplace ?? null];
    return c.json(await withSession(db, null, async (tx) => {
      // One more row than asked for tells us whether there is a next page. Newest first; (published_at, id) never repeats.
      const rows = (await tx.query<Row>(
        `SELECT id, slug, title, description, category::text AS category, city, area, employment_type::text AS employment_type,
                workplace::text AS workplace, work_days::int[] AS work_days, to_char(start_time, 'HH24:MI') AS start_time,
                to_char(end_time, 'HH24:MI') AS end_time, shift::text AS shift, weekly_hours::float8 AS weekly_hours,
                salary_min::float8 AS salary_min, salary_max::float8 AS salary_max, salary_basis::text AS salary_basis,
                company_name, industry, published_at, expires_at, avg_response_days::float8 AS avg_response_days,
                published_at::text AS cursor_ts
           FROM app.public_job_list()
          WHERE ($1::text IS NULL OR strpos(lower(title), lower($1)) > 0 OR strpos(lower(description), lower($1)) > 0)
          AND ($2::text IS NULL OR category::text = $2)
          AND ($3::text IS NULL OR city = $3)
          AND ($4::text IS NULL OR employment_type::text = $4)
          AND ($5::text IS NULL OR workplace::text = $5)
            AND ($6::text IS NULL OR (published_at, id) < ($6::timestamptz, $7::uuid))
          ORDER BY published_at DESC, id DESC
          LIMIT $8`,
        [...filters, cur?.ts ?? null, cur?.id ?? null, q.limit + 1],
      )).rows;
      // Counts next to each filter, over everything the current filters match (not just this page).
      const counts = (await tx.query<{ facet: string; value: string; n: number }>(
        `WITH base AS (SELECT category::text AS category, city, employment_type::text AS employment_type, workplace::text AS workplace
                         FROM app.public_job_list()
                        WHERE ($1::text IS NULL OR strpos(lower(title), lower($1)) > 0 OR strpos(lower(description), lower($1)) > 0)
                          AND ($2::text IS NULL OR category::text = $2)
                          AND ($3::text IS NULL OR city = $3)
                          AND ($4::text IS NULL OR employment_type::text = $4)
                          AND ($5::text IS NULL OR workplace::text = $5))
         SELECT 'category' AS facet, category AS value, count(*)::int AS n FROM base GROUP BY category
         UNION ALL SELECT 'city', city, count(*)::int FROM base GROUP BY city
         UNION ALL SELECT 'employment_type', employment_type, count(*)::int FROM base GROUP BY employment_type
         UNION ALL SELECT 'workplace', workplace, count(*)::int FROM base GROUP BY workplace`,
        filters,
      )).rows;
      const facets: Record<string, Record<string, number>> = { category: {}, city: {}, employment_type: {}, workplace: {} };
      for (const f of counts) facets[f.facet]![f.value] = f.n;
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return { items: page.map(toJob), facets, next_cursor: rows.length > q.limit && last ? encodeCursor(last.cursor_ts, last.id) : null };
    }));
  });
}
