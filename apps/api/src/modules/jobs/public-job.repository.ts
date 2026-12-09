import { BaseRepository } from '../../db/base-repository.js';
import type { Cursor } from '../../shared/cursor.js';
import type { PublicJobColumns } from '../../shared/presenters.js';

export interface PublicJobRow extends PublicJobColumns {
  id: string;
  cursor_ts: string;
}

/** q, category, city, employment_type, workplace: each null when not filtered. */
export type PublicJobFilters = [string | null, string | null, string | null, string | null, string | null];

/**
 * Reads only through app.public_job_list(), which already hides unpublished, expired and inactive-company jobs, the salary when
 * the company hid it and the company name of a confidential job. Runs with no caller context. The five filter conditions are
 * written out in each query on purpose: SQL is never assembled from pieces (lint rule).
 */
export class PublicJobRepository extends BaseRepository {
  /** Newest first; (published_at, id) never repeats, so it is the cursor. */
  page(filters: PublicJobFilters, after: Cursor | null, limit: number): Promise<PublicJobRow[]> {
    return this.many<PublicJobRow>(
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
      [...filters, after?.ts ?? null, after?.id ?? null, limit],
    );
  }

  /** Counts next to each filter, over everything the current filters match (not just one page). */
  async facets(filters: PublicJobFilters): Promise<Record<string, Record<string, number>>> {
    const rows = await this.many<{ facet: string; value: string; n: number }>(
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
    );
    const facets: Record<string, Record<string, number>> = { category: {}, city: {}, employment_type: {}, workplace: {} };
    for (const f of rows) facets[f.facet]![f.value] = f.n;
    return facets;
  }

  /** One listed job by its slug; null when it is not listed (never published, or no longer open). */
  bySlug(slug: string): Promise<PublicJobRow | null> {
    return this.maybeOne<PublicJobRow>(
      `SELECT id, slug, title, description, category::text AS category, city, area, employment_type::text AS employment_type,
              workplace::text AS workplace, work_days::int[] AS work_days, to_char(start_time, 'HH24:MI') AS start_time,
              to_char(end_time, 'HH24:MI') AS end_time, shift::text AS shift, weekly_hours::float8 AS weekly_hours,
              salary_min::float8 AS salary_min, salary_max::float8 AS salary_max, salary_basis::text AS salary_basis,
              company_name, industry, published_at, expires_at, avg_response_days::float8 AS avg_response_days,
              published_at::text AS cursor_ts
         FROM app.public_job_list()
        WHERE slug = $1`,
      [slug],
    );
  }

  /** True when a job with this slug was published once and is no longer listed (410), false when it never was (404). */
  async gone(slug: string): Promise<boolean> {
    return this.scalar<boolean>('SELECT app.public_job_gone($1) AS v', [slug]);
  }

  categories(): Promise<Array<{ category: string; track: string; name_ar: string }>> {
    return this.many('SELECT category::text AS category, track, name_ar FROM app.category_settings ORDER BY sort_order, category');
  }
}
