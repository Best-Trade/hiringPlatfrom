import Link from 'next/link';
import { loadForPage } from '../../../lib/company';
import { appStatusLabel, dateLabel, numberLabel } from '../../../lib/labels';
import { Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';
import { getPool } from '../../../lib/talent';
import { EmployeeFlash } from '../employees/flash';
import { removeEntryAction, saveEntryAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'بنك المواهب — وظفني' };

const HERE = '/employer/talent-pool';

export default async function TalentPool({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.slice(0, 100) : '';
  const folder = typeof sp.folder === 'string' ? sp.folder.slice(0, 60) : '';
  const { data, forbidden } = await loadForPage(getPool(await requireStaffToken(HERE), { q, folder }), HERE);

  return (
    <main className="wide">
      <h1>بنك المواهب</h1>
      <p>مرشحين وافقوا يتحفظوا في بنك شركتك، ومش متشاركين مع أي شركة تانية. اللي بياناته أقدم من 6 شهور بيتعلّم «محتاج تحديث».</p>
      <EmployeeFlash sp={sp} done="اتسجّل." />
      {!data ? (
        <Unavailable here={HERE} forbidden={forbidden} what="بنك المواهب" />
      ) : (
        <>
          <form action={HERE} method="get" className="search panel" role="search">
            <label htmlFor="q">دوّر بالاسم أو الوظيفة أو المدينة</label>
            <div className="search-row">
              <input id="q" name="q" type="search" defaultValue={q} maxLength={100} autoComplete="off" />
              {folder ? <input type="hidden" name="folder" value={folder} /> : null}
              <button type="submit" className="button">
                بحث
              </button>
            </div>
          </form>
          {data.folders.length ? (
            <nav className="filters" aria-label="الفولدرات">
              <Link href={HERE} aria-current={folder ? undefined : 'page'}>
                الكل
              </Link>
              {data.folders.map((f) => (
                <Link
                  key={f.name}
                  href={`${HERE}?folder=${encodeURIComponent(f.name)}`}
                  aria-current={folder === f.name ? 'page' : undefined}
                >
                  {f.name} ({numberLabel(f.count)})
                </Link>
              ))}
            </nav>
          ) : null}
          {data.items.length === 0 ? (
            <section className="state" aria-live="polite">
              <p>{q || folder ? 'مفيش حد بالبحث ده.' : 'البنك فاضي. لما متقدم يوافق، احفظه من ملفه.'}</p>
            </section>
          ) : (
            <ul className="panel rows pool" aria-label="بنك المواهب">
              {data.items.map((e) => (
                <li key={e.id}>
                  <div className="pool-who">
                    <span className="avatar round" aria-hidden="true">
                      {e.candidate_name.trim().charAt(0)}
                    </span>
                    <div>
                      <h2>{e.candidate_name}</h2>
                      <p className="hint">{e.city ?? 'مدينة غير محددة'}</p>
                    </div>
                    {e.needs_update ? <span className="pill off">محتاج تحديث</span> : null}
                  </div>
                  <p>
                    {e.last_job ? `آخر وظيفة قدّم عليها: ${e.last_job}` : '—'}
                    {e.last_status ? ` · ${appStatusLabel(e.last_status)}` : ''}
                    {e.last_applied_at ? ` · ${dateLabel(e.last_applied_at)}` : ''}
                  </p>
                  <form action={saveEntryAction} className="pool-edit">
                    <input type="hidden" name="id" value={e.id} />
                    <label htmlFor={`r-${e.id}`}>تقييم الفريق</label>
                    <select id={`r-${e.id}`} name="rating" defaultValue={e.rating ? String(e.rating) : ''}>
                      <option value="">—</option>
                      {[5, 4, 3, 2, 1].map((n) => (
                        <option key={n} value={n}>
                          {'★'.repeat(n)}
                        </option>
                      ))}
                    </select>
                    <label htmlFor={`f-${e.id}`}>الفولدر</label>
                    <input id={`f-${e.id}`} name="folder" type="text" maxLength={60} defaultValue={e.folder ?? ''} />
                    <button className="button secondary" type="submit">
                      احفظ
                    </button>
                  </form>
                  <details className="withdraw">
                    <summary>شيله من البنك</summary>
                    <form action={removeEntryAction}>
                      <input type="hidden" name="id" value={e.id} />
                      <button className="button secondary danger" type="submit">
                        أيوه، شيله
                      </button>
                    </form>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </main>
  );
}
