import { getReviewQueue, type ReviewItem } from '../../../lib/admin';
import { requireAdminToken } from '../../../lib/admin-session';
import { ApiError } from '../../../lib/api';
import {
  JOB_RETURN_REASONS,
  dateTimeLabel,
  employmentLabel,
  numberLabel,
  reviewFlagLabel,
  salaryLabel,
  verificationLabel,
  workDaysLabel,
  workplaceLabel,
} from '../../../lib/labels';
import { redirect } from 'next/navigation';
import { adminLogout, reviewAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'مراجعة الوظايف — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

const HERE = '/admin/jobs';
const DONE: Record<string, string> = { publish: 'الوظيفة اتنشرت.', return_to_company: 'الوظيفة رجعت للشركة ومعاها السبب.' };
const PROBLEMS: Record<string, string> = {
  reason_required: 'اختار سبب الإرجاع.',
  company_not_verified: 'مينفعش تتنشر: الشركة لسه مش موثّقة.',
  plan_open_jobs_limit: 'مينفعش تتنشر: الشركة وصلت للحد الأقصى للوظايف المفتوحة في باقتها.',
  job_not_pending_review: 'الوظيفة دي مبقتش في المراجعة.',
  job_title_required: 'مينفعش تتنشر: لازم الشركة تختار المسمى الوظيفي من القايمة. رجّعها لها.',
  failed: 'حصل خطأ ومقدرناش نكمّل. جرّب تاني.',
};

export default async function ReviewQueue({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = await requireAdminToken(HERE);
  let jobs: ReviewItem[] | null = null;
  try {
    const r = await getReviewQueue(token);
    if (r.ok) jobs = r.data;
    else if (r.problem.status === 401) redirect(`/admin/session/refresh?next=${encodeURIComponent(HERE)}`);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  const done = typeof sp.done === 'string' ? DONE[sp.done] : undefined;
  const problem = typeof sp.problem === 'string' ? (PROBLEMS[sp.problem] ?? PROBLEMS.failed) : undefined;

  return (
    <main>
      <h1>مراجعة الوظايف</h1>
      <form action={adminLogout}>
        <button className="button secondary" type="submit">
          خروج
        </button>
      </form>
      {done ? (
        <p className="notice" role="status">
          {done}
        </p>
      ) : null}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
      {!jobs ? (
        <section className="state" role="alert">
          <p>مقدرناش نحمّل القايمة دلوقتي. حدّث الصفحة وجرّب تاني.</p>
        </section>
      ) : jobs.length === 0 ? (
        <section className="state">
          <p>مفيش وظايف مستنية مراجعة.</p>
        </section>
      ) : (
        <>
          <p className="hint">{numberLabel(jobs.length)} مستنية، الأقدم الأول.</p>
          {jobs.map((j) => (
            <Job key={j.id} job={j} />
          ))}
        </>
      )}
    </main>
  );
}

function Job({ job: j }: { job: ReviewItem }) {
  const { salary, schedule } = j;
  const facts: [string, string | null][] = [
    ['المكان', `${j.city} — ${workplaceLabel(j.workplace)}`],
    ['نوع التوظيف', employmentLabel(j.employment_type)],
    [
      'المرتب',
      salary.min !== null && salary.max !== null ? salaryLabel({ min: salary.min, max: salary.max, basis: salary.basis ?? '' }) : null,
    ],
    ['أيام الشغل', schedule.work_days?.length ? workDaysLabel(schedule.work_days) : null],
    ['المواعيد', schedule.start_time ? `${schedule.start_time} – ${schedule.end_time}` : null],
    ['ساعات الأسبوع', schedule.weekly_hours !== null ? numberLabel(schedule.weekly_hours) : null],
    ['اتبعتت', dateTimeLabel(j.submitted_at)],
  ];
  return (
    <article className="job" aria-labelledby={`t-${j.id}`}>
      <h2 id={`t-${j.id}`}>{j.title}</h2>
      <p className="company">
        {j.company_name} — {verificationLabel(j.company_verification)}
      </p>
      {j.times_returned > 0 ? <p className="hint">رجعت للشركة قبل كده {numberLabel(j.times_returned)} مرة.</p> : null}
      {j.flags.length > 0 ? (
        <ul className="error" aria-label="حاجات تتراجع">
          {j.flags.map((f) => (
            <li key={f}>{reviewFlagLabel(f)}</li>
          ))}
        </ul>
      ) : null}
      <dl className="facts-list">
        {facts.map(([term, value]) =>
          value ? (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      <h3>الوصف</h3>
      <p className="description">{j.description}</p>
      {j.requirements.length > 0 ? (
        <>
          <h3>الشروط</h3>
          <ul>
            {j.requirements.map((r, i) => (
              <li key={i}>
                {r.text} ({r.kind === 'must' ? 'أساسي' : 'إضافي'})
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <form action={reviewAction}>
        <input type="hidden" name="id" value={j.id} />
        <input type="hidden" name="decision" value="publish" />
        <button className="button" type="submit">
          انشر الوظيفة
        </button>
      </form>
      <details>
        <summary>رجّعها للشركة</summary>
        <form action={reviewAction} className="form">
          <input type="hidden" name="id" value={j.id} />
          <input type="hidden" name="decision" value="return_to_company" />
          <label htmlFor={`reason-${j.id}`}>السبب</label>
          <select id={`reason-${j.id}`} name="reason_code" required defaultValue="">
            <option value="">اختار السبب</option>
            {Object.entries(JOB_RETURN_REASONS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <label htmlFor={`note-${j.id}`}>ملاحظة للشركة (اختياري)</label>
          <textarea id={`note-${j.id}`} name="note" rows={3} maxLength={1000} />
          <button className="button secondary" type="submit">
            ابعت الإرجاع
          </button>
        </form>
      </details>
    </article>
  );
}
