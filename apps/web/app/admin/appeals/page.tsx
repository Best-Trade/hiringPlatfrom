import { getAppeals } from '../../../lib/admin';
import { loadForAdmin } from '../../../lib/admin-page';
import { appealKindLabel, dateLabel } from '../../../lib/labels';
import { Outcome } from '../outcome';
import { resolveAppealAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'الاعتراضات — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

export default async function Appeals({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const all = await loadForAdmin('/admin/appeals', getAppeals);
  const open = all?.filter((a) => a.status === 'submitted' || a.status === 'in_review') ?? [];
  return (
    <main>
      <h1>الاعتراضات</h1>
      <Outcome sp={sp} done="الرد اتسجّل." />
      {!all ? (
        <p className="error" role="alert">
          مقدرناش نحمّل الاعتراضات دلوقتي. جرّب تاني.
        </p>
      ) : open.length === 0 ? (
        <p className="hint">مفيش اعتراضات مفتوحة.</p>
      ) : (
        <ul className="plain">
          {open.map((a) => (
            <li key={a.id} className="job">
              <h2>{appealKindLabel(a.kind)}</h2>
              <p>
                {a.overdue ? 'متأخر — ' : ''}آخر ميعاد للرد {dateLabel(a.due_at)}
              </p>
              <p>{a.body}</p>
              <form action={resolveAppealAction} className="form">
                <input type="hidden" name="id" value={a.id} />
                <label htmlFor={`n-${a.id}`}>الرد اللي هيتسجل</label>
                <textarea id={`n-${a.id}`} name="note" rows={3} required minLength={10} maxLength={2000} />
                <button className="button" type="submit" name="decision" value="accepted">
                  اقبل الاعتراض
                </button>
                <button className="button secondary" type="submit" name="decision" value="rejected">
                  ارفضه
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
