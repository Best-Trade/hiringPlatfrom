import { listHireResults, loadForPage } from '../../../lib/company';
import { dateLabel, hireResultLabel } from '../../../lib/labels';
import { Flash, NotReady, Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';
import { hireOutcomeAction } from '../account-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'نتايج التعيين — منصة التوظيف بالدليل' };

const COUNT_ORDER = ['pending', 'retained_successful', 'retained_not_successful', 'not_retained', 'not_measurable'];

export default async function HireResults({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const here = '/employer/hire-results';
  const token = await requireStaffToken(here);
  const sp = await searchParams;
  const { data, forbidden, notReady } = await loadForPage(listHireResults(token), here, { missingIsNotReady: true });
  return (
    <main>
      <h1>نتايج التعيين</h1>
      <p className="hint">النتيجة بتتحسب في المنصة بتعريف واحد. اللي كمّل مش بالضرورة ناجح، وإحنا مش بنخمّن النجاح.</p>
      <Flash sp={sp} done={{ saved: 'سجّلنا تقييم الـ 90 يوم.' }} />
      {notReady ? (
        <NotReady what="نتايج التعيين" />
      ) : !data ? (
        forbidden ? (
          <section className="state" role="alert">
            <p>نتايج التعيين متاحة لصاحب الشركة ومسؤول التوظيف بس.</p>
          </section>
        ) : (
          <Unavailable here={here} forbidden={false} what="نتايج التعيين" />
        )
      ) : data.items.length === 0 ? (
        <section className="state" aria-live="polite">
          <p>لسه مفيش تعيينات ليها نتيجة.</p>
        </section>
      ) : (
        <>
          <ul className="facts" aria-label="الملخص">
            {COUNT_ORDER.filter((k) => data.counts[k]).map((k) => (
              <li key={k}>
                {hireResultLabel(k)}: {new Intl.NumberFormat('ar-EG').format(data.counts[k] ?? 0)}
              </li>
            ))}
          </ul>
          <ul className="jobs" aria-label="التعيينات">
            {data.items.map((h) => (
              <li key={h.decision_id} className="job">
                <p className="status">{hireResultLabel(h.result)}</p>
                <p className="facts">ميعاد تقييم الـ 90 يوم: {dateLabel(h.due_at)}</p>
                {h.result === 'pending' ? (
                  <details>
                    <summary>سجّل تقييم الـ 90 يوم</summary>
                    <form action={hireOutcomeAction} className="form">
                      <input type="hidden" name="id" value={h.decision_id} />
                      <fieldset>
                        <legend>الموظف لسه شغّال؟</legend>
                        <label className="check">
                          <input type="radio" name="still_employed" value="yes" /> أيوه
                        </label>
                        <label className="check">
                          <input type="radio" name="still_employed" value="no" /> لأ
                        </label>
                      </fieldset>
                      <p className="hint">لو لسه شغّال:</p>
                      <label htmlFor={`pp-${h.decision_id}`}>عدّى فترة التجربة؟</label>
                      <select id={`pp-${h.decision_id}`} name="passed_probation" defaultValue="">
                        <option value="">—</option>
                        <option value="yes">أيوه</option>
                        <option value="no">لأ</option>
                        <option value="no_probation">مفيش فترة تجربة</option>
                      </select>
                      <label htmlFor={`mt-${h.decision_id}`}>حقق الأهداف المتفق عليها؟</label>
                      <select id={`mt-${h.decision_id}`} name="met_targets" defaultValue="">
                        <option value="">—</option>
                        <option value="yes">أيوه</option>
                        <option value="partially">جزئيًا</option>
                        <option value="no">لأ</option>
                        <option value="no_targets">مفيش أهداف متفق عليها</option>
                      </select>
                      <p className="hint">لو مشي:</p>
                      <label htmlFor={`lb-${h.decision_id}`}>مين اللي أنهى الشغل؟</label>
                      <select id={`lb-${h.decision_id}`} name="left_by" defaultValue="">
                        <option value="">—</option>
                        <option value="employee">الموظف</option>
                        <option value="company">الشركة</option>
                      </select>
                      <label htmlFor={`lr-${h.decision_id}`}>السبب</label>
                      <select id={`lr-${h.decision_id}`} name="leave_reason" defaultValue="">
                        <option value="">—</option>
                        <option value="better_offer">عرض أحسن</option>
                        <option value="schedule_location">المواعيد أو المكان</option>
                        <option value="performance">الأداء</option>
                        <option value="personal">ظروف شخصية</option>
                        <option value="unknown">مش معروف</option>
                        <option value="other">حاجة تانية</option>
                      </select>
                      <label htmlFor={`nt-${h.decision_id}`}>ملاحظة (اختياري)</label>
                      <textarea id={`nt-${h.decision_id}`} name="note" rows={3} maxLength={1000} />
                      <button className="button" type="submit">
                        سجّل التقييم
                      </button>
                    </form>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
