import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../../lib/api';
import { getShortlist, unwrapForCompanyPage, type ShortlistEntry } from '../../../../../lib/company';
import { appStatusLabel, checkLabel, dateLabel } from '../../../../../lib/labels';
import { requireStaffToken } from '../../../../../lib/staff-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'القايمة المختصرة — وظفني' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Shortlist({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const here = `/employer/jobs/${id}/shortlist`;
  const token = await requireStaffToken(here);
  let list: ShortlistEntry[] | null = null;
  try {
    list = unwrapForCompanyPage(await getShortlist(id, token), here);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  return (
    <main className="wide">
      <p className="crumb">
        <Link href={`/employer/jobs/${id}`}>← الوظيفة</Link>
      </p>
      <h1>القايمة المختصرة</h1>
      {!list ? (
        <section className="state" role="alert">
          <p>مقدرناش نحمّل القايمة دلوقتي. جرّب تاني.</p>
          <Link className="button" href={here}>
            حاول تاني
          </Link>
        </section>
      ) : list.length === 0 ? (
        <section className="state" aria-live="polite">
          <p>لسه مفيش حد في القايمة المختصرة. ضمّ مرشحين من صفحة الوظيفة.</p>
        </section>
      ) : (
        <>
          <p className="hint">الدرجات لسه مش محسوبة. تحت كل اسم الشروط زي ما المتقدم قالها.</p>
          <ul className="shortlist" aria-label="القايمة المختصرة">
            {list.map((a) => (
              <li key={a.application_id} className="job">
                <span className="avatar round" aria-hidden="true">
                  {a.candidate_display_name.trim().charAt(0)}
                </span>
                <h2>
                  <Link href={`/employer/applications/${a.application_id}`}>{a.candidate_display_name}</Link>
                </h2>
                <p className="status">{appStatusLabel(a.status)}</p>
                <p className="facts">
                  {a.city ?? 'مدينة غير محددة'} · قدّم {dateLabel(a.applied_at)}
                </p>
                <ul className="check-chips">
                  {(a.checks ?? []).map((c) => (
                    <li key={c.requirement}>
                      {c.requirement}: {checkLabel(c.result)}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
