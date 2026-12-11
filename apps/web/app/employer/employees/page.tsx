import Link from 'next/link';
import { loadForPage } from '../../../lib/company';
import { dateLabel, numberLabel } from '../../../lib/labels';
import { Unavailable } from '../../../lib/page-state';
import { EMPLOYEE_STATUS, listEmployees, type Employee } from '../../../lib/post-hire';
import { requireStaffToken } from '../../../lib/staff-session';
import { AddEmployeeForm } from './add-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'الموظفين الجداد — وظفني' };

const HERE = '/employer/employees';
const TABS = ['onboarding', 'probation', 'confirmed'] as const;

function nextStep(e: Employee): string {
  const review = /^review_due_(\d+)$/.exec(e.next_action ?? '')?.[1];
  if (review) return `تقييم يوم ${numberLabel(Number(review))}${e.next_action_due ? ` — ${dateLabel(e.next_action_due)}` : ''}`;
  if (e.next_action === 'docs_missing') {
    return `الاستلام: ${numberLabel(e.onboarding_progress.done)} من ${numberLabel(e.onboarding_progress.total)}`;
  }
  return '—';
}

export default async function Employees({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = await requireStaffToken(HERE);
  const { data, forbidden } = await loadForPage(listEmployees(token), HERE);
  const show = TABS.find((t) => t === sp.show);
  const total = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;
  const rows = data?.items.filter((e) => !show || e.status === show) ?? [];

  return (
    <main className="wide">
      <p className="kicker">من التعيين لأول 90 يوم</p>
      <h1>الموظفين الجداد</h1>
      <p>كل اللي اتعيّنوا من المنصة، من خطاب العرض لحد قرار التثبيت.</p>
      <p className="crumb">
        <Link href="/employer/employees/template">قالب الاستلام</Link>
      </p>
      {sp.added ? (
        <p className="notice" role="status">
          أضفنا الموظف.
        </p>
      ) : null}
      {!data ? (
        <Unavailable here={HERE} forbidden={forbidden} what="الموظفين" />
      ) : (
        <>
          <dl className="metrics">
            {TABS.map((t) => (
              <div key={t} className="metric">
                <dt>{EMPLOYEE_STATUS[t]}</dt>
                <dd>{numberLabel(data.counts[t] ?? 0)}</dd>
              </div>
            ))}
          </dl>
          <nav className="filters" aria-label="مرحلة الموظف">
            <Link href={HERE} aria-current={show ? undefined : 'page'}>
              الكل ({numberLabel(total)})
            </Link>
            {TABS.map((t) => (
              <Link key={t} href={`${HERE}?show=${t}`} aria-current={show === t ? 'page' : undefined}>
                {EMPLOYEE_STATUS[t]} ({numberLabel(data.counts[t] ?? 0)})
              </Link>
            ))}
          </nav>
          {rows.length === 0 ? (
            <section className="state" aria-live="polite">
              <p>{show ? 'مفيش حد في المرحلة دي.' : 'لسه مفيش موظفين. لما مرشح يقبل عرض هيظهر هنا.'}</p>
            </section>
          ) : (
            <ul className="panel rows people" aria-label="الموظفين">
              {rows.map((e) => (
                <li key={e.id}>
                  <span className="avatar round" aria-hidden="true">
                    {e.full_name.trim().charAt(0)}
                  </span>
                  <div>
                    <h2>
                      <Link href={`/employer/employees/${e.id}/${e.status === 'onboarding' ? 'onboarding' : 'probation'}`}>
                        {e.full_name}
                      </Link>
                    </h2>
                    <p className="hint">
                      {e.job_title}
                      {e.source === 'external' ? ' · من بره المنصة' : ''}
                    </p>
                  </div>
                  <span className={`pill ${e.status === 'confirmed' ? 'on' : 'off'}`}>{EMPLOYEE_STATUS[e.status]}</span>
                  <p className="hint">{e.probation_day ? `يوم ${numberLabel(e.probation_day)} من التجربة` : dateLabel(e.start_date)}</p>
                  <p>{nextStep(e)}</p>
                </li>
              ))}
            </ul>
          )}
          <details className="panel">
            <summary className="add-summary">+ أضف موظف من بره المنصة</summary>
            <AddEmployeeForm />
          </details>
        </>
      )}
    </main>
  );
}
