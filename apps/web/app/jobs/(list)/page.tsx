import Link from 'next/link';
import { ApiError, listPublicJobs, type JobsPage, type JobsQuery } from '../../../lib/api';
import { CATEGORIES, CATEGORY_LABELS } from '../../../lib/job-form';
import { employmentLabel, salaryLabel, workplaceLabel } from '../../../lib/labels';

const TYPES = ['full_time', 'part_time', 'freelance', 'internship'];
const PLACES = ['onsite', 'remote', 'hybrid'];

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
  // What the visitor chose, kept when they change one thing.
  const chosen: Record<string, string> = {};
  for (const key of ['q', 'category', 'city', 'employment_type', 'workplace'] as const) if (query[key]) chosen[key] = query[key];
  const href = (change: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...chosen, ...change })) if (v) next.set(k, v);
    return next.size ? `/jobs?${next}` : '/jobs';
  };
  const here = href({});
  const groups = [
    { key: 'employment_type' as const, title: 'نوع الدوام', values: TYPES, label: employmentLabel },
    { key: 'workplace' as const, title: 'مكان العمل', values: PLACES, label: workplaceLabel },
    { key: 'category' as const, title: 'التخصص', values: CATEGORIES, label: (c: string) => CATEGORY_LABELS[c] ?? c },
  ];
  const filtered = Object.keys(chosen).length > 0;

  return (
    <main className="jobs-page">
      <h1>الوظايف</h1>
      <form action="/jobs" method="get" className="search" role="search">
        <label htmlFor="q">دوّر على وظيفة</label>
        {Object.entries(chosen)
          .filter(([k]) => k !== 'q')
          .map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
        <div className="search-row">
          <input id="q" name="q" type="search" defaultValue={q ?? ''} maxLength={100} autoComplete="off" />
          <button type="submit" className="button">
            بحث
          </button>
        </div>
      </form>

      <div className="browse">
        <nav className="browse-filters" aria-label="نوع الشغل">
          <div className="filter-head">
            <strong>فلترة</strong>
            {filtered ? <Link href="/jobs">مسح الكل</Link> : null}
          </div>
          {groups.map((g) => (
            <div key={g.key} className="filter-group">
              <p>{g.title}</p>
              <div>
                {g.values.map((v) => {
                  const on = query[g.key] === v;
                  return (
                    <Link key={v} href={href({ [g.key]: on ? undefined : v })} aria-current={on ? 'true' : undefined}>
                      {g.label(v)}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        <div className="results">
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
                <Link className="button secondary" href={href({ cursor: page.next_cursor })}>
                  شوف وظايف أكتر
                </Link>
              ) : null}
            </>
          ) : (
            <section className="state" aria-live="polite">
              <p>{filtered ? 'مفيش وظايف بتطابق بحثك. جرّب كلمة تانية.' : 'مفيش وظايف متاحة دلوقتي. ارجع تاني قريب.'}</p>
              <Link className="button secondary" href={filtered ? '/jobs' : '/'}>
                {filtered ? 'شوف كل الوظايف' : 'الرئيسية'}
              </Link>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
