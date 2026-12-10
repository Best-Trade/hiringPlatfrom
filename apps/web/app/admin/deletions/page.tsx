import { getDeletions } from '../../../lib/admin';
import { loadForAdmin } from '../../../lib/admin-page';
import { dateLabel } from '../../../lib/labels';
import { Outcome } from '../outcome';
import { executeDeletionAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'طلبات مسح البيانات — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

export default async function Deletions({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const all = await loadForAdmin('/admin/deletions', getDeletions);
  const open = all?.filter((d) => d.status === 'open' || d.status === 'in_progress') ?? [];
  return (
    <main>
      <h1>طلبات مسح البيانات</h1>
      <p className="hint">التنفيذ بيمسح بيانات المرشح وبيسحب طلباته المفتوحة، ومينفعش يترجع. لمشرف أول بس.</p>
      <Outcome sp={sp} done="البيانات اتمسحت." />
      {!all ? (
        <p className="error" role="alert">
          مقدرناش نحمّل الطلبات دلوقتي. جرّب تاني.
        </p>
      ) : open.length === 0 ? (
        <p className="hint">مفيش طلبات مستنية.</p>
      ) : (
        <ul className="plain">
          {open.map((d) => (
            <li key={d.id} className="job">
              <h2>
                مرشح <span dir="ltr">{d.candidate_id.slice(0, 8)}</span>
              </h2>
              <p>
                {d.overdue ? 'متأخر — ' : ''}آخر ميعاد {dateLabel(d.due_at)}
              </p>
              <form action={executeDeletionAction} className="form">
                <input type="hidden" name="id" value={d.id} />
                <label className="choice">
                  <input type="checkbox" name="confirm" required /> متأكد إني عايز أمسح البيانات نهائيًا
                </label>
                <button className="button secondary" type="submit">
                  امسح البيانات
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
