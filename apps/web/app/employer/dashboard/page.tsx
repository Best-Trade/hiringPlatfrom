import Link from 'next/link';
import { getDashboard, loadForPage } from '../../../lib/company';
import { jobStatusLabel, numberLabel } from '../../../lib/labels';
import { Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'المؤشرات — وظفني' };

// The kinds the API sends (organization.service.ts) with the words for them and the screen that handles each. The link the API sends
// is an API path, not a screen of ours, so it is not used.
const ACTIONS: Record<string, { label: string; href: string }> = {
  new_applications: { label: 'طلبات جديدة مستنية مراجعتك', href: '/employer' },
  interviews_to_mark: { label: 'مقابلات محتاجة تسجيل حضور', href: '/employer' },
  hide_events_to_answer: { label: 'وظايف مخفية مستنية ردك', href: '/employer/hidden-jobs' },
  jobs_expiring_soon: { label: 'وظايف قربت تنتهي', href: '/employer' },
};
const dec = new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 1 });
const n = (v: number | null | undefined, unit: string) =>
  v === null || v === undefined ? 'لسه مفيش قياس كفاية' : `${dec.format(v)} ${unit}`;

export default async function DashboardPage() {
  const here = '/employer/dashboard';
  const token = await requireStaffToken(here);
  const { data: d, forbidden } = await loadForPage(getDashboard(token), here);
  return (
    <main className="wide">
      <div className="page-head">
        <h1>المؤشرات</h1>
        <Link className="button" href="/employer/jobs/new">
          + وظيفة جديدة
        </Link>
      </div>
      {!d ? (
        <Unavailable here={here} forbidden={forbidden} what="المؤشرات" />
      ) : (
        <>
          <section aria-label="الأرقام">
            <dl className="metrics">
              <div className="metric main-metric">
                <dt>الوقت لحد قايمة مختصرة مؤهلة</dt>
                <dd>{n(d.time_to_qualified_shortlist_days, 'يوم')}</dd>
                {d.baseline_time_to_shortlist_days !== null ? (
                  <dd className="metric-note">قبل المنصة: {dec.format(d.baseline_time_to_shortlist_days)} يوم</dd>
                ) : null}
              </div>
              <div className="metric">
                <dt>ساعات موارد بشرية اتوفرت</dt>
                <dd>{n(d.hr_hours_saved, 'ساعة')}</dd>
              </div>
              <div className="metric">
                <dt>حضور المقابلات</dt>
                <dd>{n(d.interview_attendance_pct, 'في المية')}</dd>
              </div>
              <div className="metric">
                <dt>استمرار المعيّنين بعد 90 يوم</dt>
                <dd>
                  {d.retention_90d
                    ? `${numberLabel(d.retention_90d.retained)} من ${numberLabel(d.retention_90d.total)}`
                    : 'لسه مفيش قياس كفاية'}
                </dd>
              </div>
            </dl>
            <p className="hint">كل رقم من القياس الفعلي، ولو مفيش بيانات كفاية بنقولك بدل ما نخمّن.</p>
          </section>

          <section className="panel" aria-label="محتاج تتصرف فيه">
            <h2>محتاج قرارك</h2>
            {d.action_items.length === 0 ? (
              <p>مفيش حاجة مستنياك دلوقتي.</p>
            ) : (
              <ul className="actions-list">
                {d.action_items.map((a, i) => (
                  <li key={a.kind} className={`tone-${i % 3}`}>
                    <Link href={ACTIONS[a.kind]?.href ?? '/employer'}>
                      {ACTIONS[a.kind]?.label ?? 'شغل محتاج متابعة'}: {numberLabel(a.count)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {d.jobs?.length ? (
            <section className="panel" aria-label="وظايفك">
              <h2>وظايفك</h2>
              <ul className="rows">
                {d.jobs.map((j) => (
                  <li key={j.id}>
                    <div className="row-head">
                      <h3>
                        <Link href={`/employer/jobs/${j.id}`}>{j.title}</Link>
                      </h3>
                      <span className="pill off">{jobStatusLabel(j.status)}</span>
                    </div>
                    <ul className="counts">
                      <li>
                        <strong>{numberLabel(j.applications)}</strong> قدّموا
                      </li>
                      <li>
                        <strong>{numberLabel(j.new_applications)}</strong> جداد
                      </li>
                      <li>
                        <strong>{numberLabel(j.shortlisted)}</strong> في القايمة المختصرة
                      </li>
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </main>
  );
}
