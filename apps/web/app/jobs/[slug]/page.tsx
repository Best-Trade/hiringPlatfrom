import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { getPublicJob, type JobDetail } from '../../../lib/candidate';
import { employmentLabel, numberLabel, salaryLabel, shiftLabel, workDaysLabel, workplaceLabel } from '../../../lib/labels';

export const dynamic = 'force-dynamic';

export default async function JobPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let job: JobDetail | null = null;
  let gone = false;
  let failed = false;
  try {
    const r = await getPublicJob(slug);
    if (r.ok) job = r.data;
    else if (r.problem.status === 404) notFound();
    else if (r.problem.status === 410) gone = true;
    else failed = true;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    failed = true;
    console.error(JSON.stringify({ event: 'job_load_failed', reason: e.message, status: e.status }));
  }

  if (gone) {
    return (
      <main>
        <h1>الوظيفة دي خلصت</h1>
        <section className="state" aria-live="polite">
          <p>الشركة قفلت التقديم على الوظيفة دي أو مدتها انتهت.</p>
          <Link className="button" href="/jobs">
            شوف وظايف تانية
          </Link>
        </section>
      </main>
    );
  }
  if (failed || !job) {
    return (
      <main>
        <h1>الوظيفة</h1>
        <section className="state" role="alert">
          <p>مقدرناش نحمّل الوظيفة دلوقتي. جرّب تاني.</p>
          <Link className="button" href={`/jobs/${encodeURIComponent(slug)}`}>
            حاول تاني
          </Link>
        </section>
      </main>
    );
  }

  const salary = salaryLabel(job.salary);
  const shift = shiftLabel(job.schedule.shift);
  const hours = job.schedule.start_time && job.schedule.end_time ? `من ${job.schedule.start_time} إلى ${job.schedule.end_time}` : null;
  return (
    <main className="job-page">
      <p className="crumb">
        <Link href="/jobs">← كل الوظايف</Link>
      </p>
      <div className="job-layout">
        <div>
          <section className="panel">
            <div className="job-head">
              <span className="avatar" aria-hidden="true">
                {(job.company_name ?? 'ش').trim().charAt(0)}
              </span>
              <div>
                <h1>{job.title}</h1>
                <p className="company">{job.company_name ?? 'شركة غير معلنة'}</p>
              </div>
            </div>
            <dl className="facts-list">
              <dt>المكان</dt>
              <dd>{[job.city, job.area].filter(Boolean).join('، ')}</dd>
              <dt>نوع الشغل</dt>
              <dd>{[employmentLabel(job.employment_type), workplaceLabel(job.workplace)].join(' · ')}</dd>
              <dt>أيام العمل</dt>
              <dd>
                {[
                  workDaysLabel(job.schedule.work_days),
                  hours,
                  shift,
                  job.schedule.weekly_hours ? `${numberLabel(job.schedule.weekly_hours)} ساعة في الأسبوع` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </dd>
              {salary ? (
                <>
                  <dt>المرتب</dt>
                  <dd>{salary}</dd>
                </>
              ) : null}
              {job.typical_response_days != null ? (
                <>
                  <dt>الرد</dt>
                  <dd>الشركة بترد غالبًا خلال {numberLabel(Math.max(1, Math.round(job.typical_response_days)))} يوم</dd>
                </>
              ) : null}
            </dl>
          </section>
          {job.description ? (
            <section className="panel" aria-labelledby="desc">
              <h2 id="desc">عن الوظيفة</h2>
              <p className="prose">{job.description}</p>
            </section>
          ) : null}
        </div>
        <aside className="apply-box">
          <Link className="button" href={`/jobs/${encodeURIComponent(job.slug)}/apply`}>
            قدّم على الوظيفة
          </Link>
          <Link className="report" href={`/jobs/${encodeURIComponent(job.slug)}/report`}>
            بلّغ عن الوظيفة
          </Link>
        </aside>
      </div>
    </main>
  );
}
