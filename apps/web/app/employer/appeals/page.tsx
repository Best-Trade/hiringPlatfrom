import { listAppeals, loadForPage } from '../../../lib/company';
import { appealStatusLabel, dateLabel } from '../../../lib/labels';
import { Flash, Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';
import { resolveAppealAction } from '../account-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'الاعتراضات — منصة التوظيف بالدليل' };

export default async function Appeals({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const here = '/employer/appeals';
  const token = await requireStaffToken(here);
  const { data: list, forbidden } = await loadForPage(listAppeals(token), here);
  const sp = await searchParams;
  return (
    <main>
      <h1>اعتراضات المرشحين</h1>
      <Flash sp={sp} done={{ resolved: 'سجّلنا ردك على الاعتراض.' }} />
      {!list ? (
        <Unavailable here={here} forbidden={forbidden} what="الاعتراضات" />
      ) : list.length === 0 ? (
        <section className="state" aria-live="polite">
          <p>مفيش اعتراضات.</p>
        </section>
      ) : (
        <ul className="jobs" aria-label="الاعتراضات">
          {list.map((a) => (
            <li key={a.id} className="job">
              <p className="status">
                {appealStatusLabel(a.status)}
                {a.overdue ? ' — عدّى ميعاد الرد' : ''}
              </p>
              <p>{a.body}</p>
              <p className="facts">الرد المطلوب قبل {dateLabel(a.due_at)}</p>
              {a.resolution_note ? <p>ردنا: {a.resolution_note}</p> : null}
              {['submitted', 'in_review'].includes(a.status) ? (
                <form action={resolveAppealAction} className="form">
                  <input type="hidden" name="id" value={a.id} />
                  <label htmlFor={`d-${a.id}`}>القرار</label>
                  <select id={`d-${a.id}`} name="decision" defaultValue="accepted">
                    <option value="accepted">قبول الاعتراض</option>
                    <option value="rejected">رفض الاعتراض</option>
                  </select>
                  <label htmlFor={`n-${a.id}`}>ملاحظة القرار</label>
                  <textarea id={`n-${a.id}`} name="resolution_note" rows={3} />
                  <button className="button" type="submit">
                    سجّل القرار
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
