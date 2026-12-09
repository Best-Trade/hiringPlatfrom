import Link from 'next/link';
import { listHideEvents, loadForPage } from '../../../lib/company';
import { dateLabel, hideDecisionLabel, numberLabel } from '../../../lib/labels';
import { Flash, Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';
import { respondToHideAction } from '../account-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'وظايف مخفية — منصة التوظيف بالدليل' };

export default async function HiddenJobs({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const here = '/employer/hidden-jobs';
  const token = await requireStaffToken(here);
  const { data: events, forbidden } = await loadForPage(listHideEvents(token), here);
  const sp = await searchParams;
  return (
    <main>
      <h1>وظايف اتخفت للمراجعة</h1>
      <p className="hint">الوظيفة بتتخفى لما توصل بلاغات. مش بنقولك مين بلّغ، بس عددهم. عندك 3 أيام عمل (الجمعة والسبت إجازة) عشان ترد.</p>
      <Flash sp={sp} done={{ responded: 'بعتنا ردك للإدارة.' }} />
      {!events ? (
        <Unavailable here={here} forbidden={forbidden} what="الوظايف المخفية" />
      ) : events.length === 0 ? (
        <section className="state" aria-live="polite">
          <p>مفيش وظايف مخفية.</p>
        </section>
      ) : (
        <ul className="jobs" aria-label="الوظايف المخفية">
          {events.map((e) => (
            <li key={e.id} className="job">
              <h2>
                <Link href={`/employer/jobs/${e.job_id}`}>وظيفة مخفية</Link>
              </h2>
              <p className="status">{hideDecisionLabel(e.decision)}</p>
              <p className="facts">
                عدد البلاغات: {numberLabel(e.report_count)} · آخر ميعاد للرد: {dateLabel(e.response_due_at)}
              </p>
              {e.company_response ? (
                <p>ردك: {e.company_response}</p>
              ) : !e.decision ? (
                <form action={respondToHideAction} className="form">
                  <input type="hidden" name="id" value={e.id} />
                  <label htmlFor={`r-${e.id}`}>ردك على البلاغات</label>
                  <textarea id={`r-${e.id}`} name="response" rows={3} />
                  <button className="button" type="submit">
                    ابعت الرد
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
