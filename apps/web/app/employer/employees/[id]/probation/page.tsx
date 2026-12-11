import Link from 'next/link';
import { notFound } from 'next/navigation';
import { unwrapForCompanyPage } from '../../../../../lib/company';
import { dateLabel, numberLabel } from '../../../../../lib/labels';
import { END_REASONS, getEmployee, getProbation, RATINGS, TARGETS_MET } from '../../../../../lib/post-hire';
import { requireStaffToken } from '../../../../../lib/staff-session';
import { EmployeeFlash } from '../../flash';
import { UUID } from '../../staff-act';
import { decisionAction, reviewAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'فترة التجربة — وظفني' };

function Options({ from }: { from: Record<string, string> }) {
  return (
    <>
      {Object.entries(from).map(([code, label]) => (
        <option key={code} value={code}>
          {label}
        </option>
      ))}
    </>
  );
}

export default async function ProbationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const here = `/employer/employees/${id}/probation`;
  const token = await requireStaffToken(here);
  const employee = unwrapForCompanyPage(await getEmployee(id, token), here);
  const p = unwrapForCompanyPage(await getProbation(id, token), here);

  return (
    <main className="wide">
      <p className="crumb">
        <Link href="/employer/employees">← الموظفين الجداد</Link>
      </p>
      <h1>
        فترة تجربة {employee.full_name} · {employee.job_title}
      </h1>
      {employee.probation_day ? <p>يوم {numberLabel(employee.probation_day)} من التجربة</p> : null}
      <p className="crumb">
        <Link href={`/employer/employees/${id}/onboarding`}>قايمة الاستلام</Link>
      </p>
      <EmployeeFlash sp={sp} done="اتسجّل." />
      {p.probation_months === 0 ? (
        <section className="state">
          <p>الموظف ده مالوش فترة تجربة.</p>
        </section>
      ) : (
        <>
          <div className="reviews">
            {p.reviews.map((r) => (
              <section key={r.id} className="panel" aria-label={`تقييم يوم ${r.day_no}`}>
                <div className="row-head">
                  <h2>تقييم يوم {numberLabel(r.day_no)}</h2>
                  {r.rating ? <span className={`pill ${r.rating === 'on_track' ? 'on' : 'off'}`}>{RATINGS[r.rating]}</span> : null}
                </div>
                {r.rating ? (
                  <p>{r.note ?? 'من غير ملاحظة.'}</p>
                ) : (
                  <form action={reviewAction} className="form">
                    <input type="hidden" name="employee" value={id} />
                    <input type="hidden" name="review" value={r.id} />
                    <p className="hint">ميعاده {dateLabel(r.due_on)}</p>
                    <label htmlFor={`rating-${r.id}`}>ماشي إزاي؟</label>
                    <select id={`rating-${r.id}`} name="rating" defaultValue="">
                      <option value="">اختار</option>
                      <Options from={RATINGS} />
                    </select>
                    <label htmlFor={`note-${r.id}`}>ملاحظة (اختياري)</label>
                    <textarea id={`note-${r.id}`} name="note" rows={2} maxLength={1000} />
                    <button className="button secondary" type="submit">
                      سجّل التقييم
                    </button>
                  </form>
                )}
              </section>
            ))}
          </div>

          {employee.targets_text ? (
            <section className="panel">
              <h2>الأهداف المتفق عليها في العرض</h2>
              <p>{employee.targets_text}</p>
            </section>
          ) : null}

          <section className="panel decision" aria-labelledby="decision">
            <h2 id="decision">القرار النهائي</h2>
            {p.decision ? (
              <p className="notice">
                {p.decision.outcome === 'confirm' ? 'اتثبّت' : 'التجربة انتهت'} يوم {dateLabel(p.decision.decided_at)}. الأهداف:{' '}
                {TARGETS_MET[p.decision.targets_met]}.
              </p>
            ) : (
              <>
                {p.probation_end_date ? <p className="caution">لازم قبل آخر يوم في التجربة: {dateLabel(p.probation_end_date)}</p> : null}
                <p className="hint">القرار مرة واحدة ومايتعدلش. مفيش «تمديد» للتجربة.</p>
                <form action={decisionAction} className="form">
                  <input type="hidden" name="employee" value={id} />
                  <label htmlFor="targets_met">الأهداف اتحققت؟</label>
                  <select id="targets_met" name="targets_met" defaultValue="">
                    <option value="">اختار</option>
                    <Options from={TARGETS_MET} />
                  </select>
                  <label htmlFor="outcome">القرار</label>
                  <select id="outcome" name="outcome" defaultValue="">
                    <option value="">اختار</option>
                    <option value="confirm">تثبيت</option>
                    <option value="end">إنهاء خلال التجربة</option>
                  </select>
                  <label htmlFor="end_reason">سبب الإنهاء (للإنهاء بس)</label>
                  <select id="end_reason" name="end_reason" defaultValue="">
                    <option value="">—</option>
                    <Options from={END_REASONS} />
                  </select>
                  <label htmlFor="note">ملاحظة (اختياري)</label>
                  <textarea id="note" name="note" rows={3} maxLength={1000} />
                  <button className="button" type="submit">
                    سجّل القرار
                  </button>
                </form>
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
