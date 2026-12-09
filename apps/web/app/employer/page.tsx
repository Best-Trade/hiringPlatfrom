import Link from 'next/link';
import { ApiError } from '../../lib/api';
import { listCompanyJobs, unwrapForCompanyPage, type CompanyJob } from '../../lib/company';
import { EMPLOYER_PROBLEMS } from '../../lib/employer-problems';
import { jobStatusLabel, numberLabel } from '../../lib/labels';
import { requireStaffToken } from '../../lib/staff-session';
import { staffLogoutAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'وظايف الشركة — منصة التوظيف بالدليل' };

const STATUSES = ['draft', 'pending_review', 'published', 'paused', 'closed'];

export default async function EmployerJobs({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const status = typeof sp.status === 'string' && STATUSES.includes(sp.status) ? sp.status : undefined;
  const here = status ? `/employer?status=${status}` : '/employer';
  const token = await requireStaffToken(here);

  let jobs: CompanyJob[] | null = null;
  try {
    jobs = unwrapForCompanyPage(await listCompanyJobs(token, status), here);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    console.error(JSON.stringify({ event: 'company_jobs_load_failed', reason: e.message, status: e.status }));
  }
  const problem = typeof sp.problem === 'string' ? EMPLOYER_PROBLEMS[sp.problem] : undefined;

  return (
    <main>
      <h1>وظايف الشركة</h1>
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
      <p>
        <Link className="button" href="/employer/jobs/new">
          وظيفة جديدة
        </Link>
      </p>
      <nav className="filters" aria-label="فلتر الحالة">
        <Link href="/employer" aria-current={status ? undefined : 'page'}>
          الكل
        </Link>
        {STATUSES.map((s) => (
          <Link key={s} href={`/employer?status=${s}`} aria-current={status === s ? 'page' : undefined}>
            {jobStatusLabel(s)}
          </Link>
        ))}
      </nav>
      {!jobs ? (
        <section className="state" role="alert">
          <p>مقدرناش نحمّل الوظايف دلوقتي. جرّب تاني.</p>
          <Link className="button" href={here}>
            حاول تاني
          </Link>
        </section>
      ) : jobs.length === 0 ? (
        <section className="state" aria-live="polite">
          <p>{status ? 'مفيش وظايف بالحالة دي.' : 'لسه معندكش وظايف.'}</p>
        </section>
      ) : (
        <ul className="jobs" aria-label="وظايف الشركة">
          {jobs.map((j) => (
            <li key={j.id} className="job">
              <h2>
                <Link href={`/employer/jobs/${j.id}`}>{j.title}</Link>
              </h2>
              <p className="status">{jobStatusLabel(j.status)}</p>
              <p className="facts">{j.city}</p>
              {j.counts?.applications !== undefined ? <p className="facts">المتقدمين: {numberLabel(j.counts.applications)}</p> : null}
            </li>
          ))}
        </ul>
      )}
      <form action={staffLogoutAction}>
        <button className="button secondary" type="submit">
          خروج
        </button>
      </form>
    </main>
  );
}
