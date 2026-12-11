import Link from 'next/link';
import { notFound } from 'next/navigation';
import { unwrapForCompanyPage } from '../../../../lib/company';
import { APPLICATION_STATUS, internApplications } from '../../../../lib/internships';
import { dateLabel, numberLabel } from '../../../../lib/labels';
import { requireStaffToken } from '../../../../lib/staff-session';
import { EmployeeFlash } from '../../employees/flash';
import { UUID } from '../../employees/staff-act';
import { internDecisionAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'متقدمين التدريب — وظفني' };

export default async function InternApplicants({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const here = `/employer/internships/${id}`;
  const list = unwrapForCompanyPage(await internApplications(id, await requireStaffToken(here)), here);
  return (
    <main className="wide">
      <p className="crumb">
        <Link href="/employer/internships">← التدريب المدفوع</Link>
      </p>
      <h1>المتقدمين للتدريب</h1>
      <EmployeeFlash sp={sp} done="اتسجّل." />
      {list.length === 0 ? (
        <section className="state">
          <p>لسه محدش قدّم.</p>
        </section>
      ) : (
        <ul className="plain" aria-label="متقدمين التدريب">
          {list.map((a, n) => (
            <li key={a.id} className="panel">
              <div className="row-head">
                <h2>متقدم {numberLabel(n + 1)}</h2>
                <span className={`pill ${a.status === 'accepted' ? 'on' : 'off'}`}>{APPLICATION_STATUS[a.status]}</span>
              </div>
              <p className="hint">قدّم {dateLabel(a.created_at)}</p>
              {a.motivation ? <p>{a.motivation}</p> : null}
              {a.entry_task_answer ? (
                <>
                  <h3>مهمة الدخول</h3>
                  <p className="prose">{a.entry_task_answer}</p>
                </>
              ) : null}
              {a.status === 'submitted' || a.status === 'shortlisted' ? (
                <form action={internDecisionAction} className="inline-form">
                  <input type="hidden" name="internship" value={id} />
                  <input type="hidden" name="application" value={a.id} />
                  <button className="button" type="submit" name="decision" value="accept">
                    اقبله
                  </button>
                  {a.status === 'submitted' ? (
                    <button className="button secondary" type="submit" name="decision" value="shortlist">
                      ضمّه للقايمة المختصرة
                    </button>
                  ) : null}
                  <button className="button secondary danger" type="submit" name="decision" value="reject">
                    ارفض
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
