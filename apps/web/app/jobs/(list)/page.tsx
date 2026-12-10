import Link from 'next/link';
import { ApiError, listPublicJobs, type JobsPage, type JobsQuery } from '../../../lib/api';
import { employmentLabel, salaryLabel, workplaceLabel } from '../../../lib/labels';

// Read on every request: a job can close at any minute, so nothing here is cached.
export const dynamic = 'force-dynamic';

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function Jobs({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const query: JobsQuery = {};
  for (const key of ['q', 'category', 'city', 'employment_type', 'workplace', 'cursor'] as const) query[key] = first(params[key]);

  let page: JobsPage | null = null;
  let failed = false;
  try {
    page = await listPublicJobs(query);
  } catch (e) {
    failed = true;
    // The reason is for the logs of the web Worker; the visitor only sees that it did not load.
    console.error(
      JSON.stringify({
        event: 'jobs_load_failed',
        reason: e instanceof ApiError ? e.message : 'unknown',
        status: e instanceof ApiError ? e.status : undefined,
      }),
    );
  }

  const q = query.q;
  const here = `/jobs${q ? `?q=${encodeURIComponent(q)}` : ''}`;

  return (
    <main>
      <h1>الوظايف</h1>
      <form action="/jobs" method="get" className="search" role="search">
        <label htmlFor="q">دوّر على وظيفة</label>
        <div className="search-row">
          <input id="q" name="q" type="search" defaultValue={q ?? ''} maxLength={100} autoComplete="off" />
          <button type="submit" className="button">
            بحث
          </button>
        </div>
      </form>

      {failed ? (
        <section className="state" role="alert">
          <p>مقدرناش نحمّل الوظايف دلوقتي. جرّب تاني.</p>
          <Link className="button" href={here}>
            حاول تاني
          </Link>
        </section>
      ) : page && page.items.length > 0 ? (
        <>
          <ul className="jobs" aria-label="نتايج البحث">
            {page.items.map((job) => {
              const salary = salaryLabel(job.salary);
              return (
                <li key={job.id} className="job card-job">
                  <span className="avatar" aria-hidden="true">
                    {(job.company_name ?? 'ش').trim().charAt(0)}
                  </span>
                  <h2>
                    <Link href={`/jobs/${encodeURIComponent(job.slug)}`}>{job.title}</Link>
                  </h2>
                  <p className="company">{job.company_name ?? 'شركة غير معلنة'}</p>
                  <p className="facts chips">
                    {[job.city, employmentLabel(job.employment_type), workplaceLabel(job.workplace)].map((t, i) => (
                      <span key={i}>{t}</span>
                    ))}
                  </p>
                  {salary ? <p className="salary">{salary}</p> : null}
                </li>
              );
            })}
          </ul>
          {page.next_cursor ? (
            <Link className="button secondary" href={`/jobs?${new URLSearchParams({ ...(q ? { q } : {}), cursor: page.next_cursor })}`}>
              شوف وظايف أكتر
            </Link>
          ) : null}
        </>
      ) : (
        <section className="state" aria-live="polite">
          <p>{q ? 'مفيش وظايف بتطابق بحثك. جرّب كلمة تانية.' : 'مفيش وظايف متاحة دلوقتي. ارجع تاني قريب.'}</p>
          <Link className="button secondary" href={q ? '/jobs' : '/'}>
            {q ? 'شوف كل الوظايف' : 'الرئيسية'}
          </Link>
        </section>
      )}
    </main>
  );
}
