import { getReports } from '../../../lib/admin';
import { loadForAdmin } from '../../../lib/admin-page';
import { dateTimeLabel, reportReasonLabel } from '../../../lib/labels';
import { Outcome } from '../outcome';
import { decideReportAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'البلاغات — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

const TARGETS: Record<string, string> = { job: 'وظيفة', company: 'شركة', candidate: 'مرشح' };

export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const all = await loadForAdmin('/admin/reports', getReports);
  const open = all?.filter((r) => r.status !== 'decided') ?? [];
  return (
    <main>
      <h1>البلاغات</h1>
      <Outcome sp={sp} done="القرار اتسجّل." />
      {!all ? (
        <p className="error" role="alert">
          مقدرناش نحمّل البلاغات دلوقتي. جرّب تاني.
        </p>
      ) : open.length === 0 ? (
        <p className="hint">مفيش بلاغات مفتوحة.</p>
      ) : (
        <ul className="plain">
          {open.map((r) => (
            <li key={r.id} className="job">
              <h2>
                {TARGETS[r.target_kind] ?? r.target_kind}: {reportReasonLabel(r.reason_code)}
              </h2>
              <p>
                {r.priority === 1 ? 'أولوية عالية. ' : ''}
                {r.overdue ? 'متأخر. ' : ''}
                {dateTimeLabel(r.created_at)}
              </p>
              {r.body ? <p>{r.body}</p> : null}
              {/* The API gives only ids for what was reported. */}
              <p className="hint" dir="ltr">
                {r.job_id ?? r.company_id ?? ''}
              </p>
              <form action={decideReportAction} className="form">
                <input type="hidden" name="id" value={r.id} />
                <label htmlFor={`n-${r.id}`}>سبب القرار</label>
                <textarea id={`n-${r.id}`} name="note" rows={3} required minLength={10} maxLength={2000} />
                <button className="button" type="submit" name="decision" value="upheld">
                  البلاغ صحيح
                </button>
                <button className="button secondary" type="submit" name="decision" value="dismissed">
                  ارفض البلاغ
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
