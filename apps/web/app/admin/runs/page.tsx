import { getJobRuns } from '../../../lib/admin';
import { loadForAdmin } from '../../../lib/admin-page';
import { dateTimeLabel } from '../../../lib/labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'المهام المجدولة — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

export default async function Runs() {
  const runs = await loadForAdmin('/admin/runs', getJobRuns);
  return (
    <main>
      <h1>المهام المجدولة</h1>
      {!runs ? (
        <p className="error" role="alert">
          مقدرناش نحمّل المهام دلوقتي. جرّب تاني.
        </p>
      ) : runs.length === 0 ? (
        <p className="hint">لسه مفيش مهام اشتغلت.</p>
      ) : (
        <ul className="plain">
          {runs.map((r) => (
            <li key={r.id} className="job">
              <p dir="ltr">{r.task}</p>
              <p className="hint">
                {r.ok === true ? 'نجحت' : r.ok === false ? 'فشلت' : 'لسه شغالة'} — {dateTimeLabel(r.started_at)}
              </p>
              {r.error ? <p className="error">{r.error}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
