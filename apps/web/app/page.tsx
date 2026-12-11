import Link from 'next/link';
import { ApiError, listPublicJobs, type PublicJob } from '../lib/api';
import { CATEGORY_LABELS } from '../lib/job-form';
import { employmentLabel, workplaceLabel } from '../lib/labels';

export const dynamic = 'force-dynamic';

const POPULAR = ['social_media', 'content', 'design', 'sales', 'accounting', 'customer_service'];

/** The newest jobs. The home page still works when they cannot be loaded. */
async function latestJobs(): Promise<PublicJob[]> {
  try {
    return (await listPublicJobs({})).items.slice(0, 6);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    console.error(JSON.stringify({ event: 'home_jobs_load_failed', reason: e.message, status: e.status }));
    return [];
  }
}

export default async function Home() {
  const jobs = await latestJobs();
  return (
    <main className="home">
      <section className="hero">
        <h1>قدّم على شغلك الجاي في دقايق، وتابع طلبك خطوة بخطوة</h1>
        <p>وظايف متراجعة قبل النشر، وحالة طلبك قدامك طول الوقت.</p>
        <form action="/jobs" method="get" className="search" role="search">
          <label htmlFor="home-q">الوظيفة أو المجال</label>
          <div className="search-row">
            <input id="home-q" name="q" type="search" maxLength={100} placeholder="مثلًا: مبيعات، محاسب، محتوى" autoComplete="off" />
            <button type="submit" className="button">
              بحث
            </button>
          </div>
        </form>
        <nav className="popular" aria-label="الأكثر بحثًا">
          <span>الأكثر بحثًا:</span>
          {POPULAR.map((c) => (
            <Link key={c} href={`/jobs?category=${c}`}>
              {CATEGORY_LABELS[c]}
            </Link>
          ))}
        </nav>
        <Link className="button secondary" href="/jobs">
          شوف الوظايف
        </Link>
      </section>

      {jobs.length > 0 ? (
        <section aria-labelledby="latest">
          <h2 id="latest">أحدث الوظايف</h2>
          <ul className="latest">
            {jobs.map((job) => (
              <li key={job.id} className="job card-job">
                <span className="avatar" aria-hidden="true">
                  {(job.company_name ?? 'ش').trim().charAt(0)}
                </span>
                <h3>
                  <Link href={`/jobs/${encodeURIComponent(job.slug)}`}>{job.title}</Link>
                </h3>
                <p className="company">{job.company_name ?? 'شركة غير معلنة'}</p>
                <p className="facts chips">
                  {[job.city, employmentLabel(job.employment_type), workplaceLabel(job.workplace)].map((t, i) => (
                    <span key={i}>{t}</span>
                  ))}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ol className="features">
        <li>
          <h2>ادخل برقم موبايلك</h2>
          <p>من غير باسورد: كود على موبايلك وخلاص.</p>
        </li>
        <li>
          <h2>قدّم على الوظيفة</h2>
          <p>جاوب أسئلة الشركة وابعت طلبك.</p>
        </li>
        <li>
          <h2>تابع ردّك</h2>
          <p>حالة طلبك واضحة، وبياناتك تحت تحكمك.</p>
        </li>
      </ol>

      <section className="cta">
        <h2>بتوظّف؟ ابعتلنا احتياجك</h2>
        <p>سيب بياناتك ونعمل لك حساب تنشر منه وظايفك.</p>
        <Link className="button" href="/companies/join">
          سجّل شركتك
        </Link>
      </section>
    </main>
  );
}
