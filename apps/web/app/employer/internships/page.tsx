import Link from 'next/link';
import { loadForPage } from '../../../lib/company';
import { dateLabel, numberLabel } from '../../../lib/labels';
import { INTERNSHIP_STATUS, listInternships } from '../../../lib/internships';
import { Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'التدريب المدفوع — وظفني' };

const HERE = '/employer/internships';

export default async function Internships({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { data, forbidden } = await loadForPage(listInternships(await requireStaffToken(HERE)), HERE);
  return (
    <main className="wide">
      <div className="page-head">
        <h1>التدريب المدفوع</h1>
        <Link className="button" href={`${HERE}/new`}>
          + تدريب جديد
        </Link>
      </div>
      <p className="crumb">
        <Link href={`${HERE}/tracker`}>متابعة المتدربين</Link>
      </p>
      {sp.published ? (
        <p className="notice" role="status">
          نشرنا التدريب.
        </p>
      ) : null}
      {sp.saved ? (
        <p className="notice" role="status">
          حفظنا التدريب كمسودة.
        </p>
      ) : null}
      {!data ? (
        <Unavailable here={HERE} forbidden={forbidden} what="التدريبات" />
      ) : data.length === 0 ? (
        <section className="state" aria-live="polite">
          <p>لسه معندكوش تدريبات.</p>
        </section>
      ) : (
        <ul className="panel rows" aria-label="التدريبات">
          {data.map((i) => (
            <li key={i.id} className="row-head">
              <div>
                <h2>
                  <Link className="tap" href={`${HERE}/${i.id}`}>
                    {i.title}
                  </Link>
                </h2>
                <p className="hint">
                  يبدأ {dateLabel(i.starts_on)} · {numberLabel(i.weeks)} أسابيع · {numberLabel(i.seats)} أماكن ·{' '}
                  {numberLabel(i.stipend_monthly)} جنيه في الشهر
                </p>
              </div>
              <span className={`pill ${i.status === 'published' ? 'on' : 'off'}`}>{INTERNSHIP_STATUS[i.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
