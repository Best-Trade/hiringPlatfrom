import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  getApplicationForCompany,
  listApplicationInterviews,
  listRejectionReasons,
  MOVES,
  unwrapForCompanyPage,
} from '../../../../lib/company';
import { EMPLOYER_PROBLEMS } from '../../../../lib/employer-problems';
import { appStatusLabel, checkLabel, dateLabel, dateTimeLabel, interviewStatusLabel, moveLabel } from '../../../../lib/labels';
import { requireStaffToken } from '../../../../lib/staff-session';
import { ContactBox } from '../../contact-box';
import { addToPoolAction } from '../../talent-pool/actions';
import { decisionAction, interviewAction, moveAction, proposeInterviewAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'طلب تقديم — وظفني' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WHO = { staff: 'الشركة', candidate: 'المتقدم', system: 'النظام' } as const;

export default async function EmployerApplication({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const here = `/employer/applications/${id}`;
  const token = await requireStaffToken(here);
  const a = unwrapForCompanyPage(await getApplicationForCompany(id, token), here);
  const moves = MOVES[a.status] ?? [];
  const reasonsResult = await listRejectionReasons(token).catch(() => null);
  const reasons = reasonsResult?.ok ? reasonsResult.data : [];
  const reasonLabel = (code: string | null | undefined) => reasons.find((r) => r.code === code)?.label_ar ?? code ?? null;
  const ivResult = await listApplicationInterviews(id, token).catch(() => null);
  const interviews = ivResult?.ok ? ivResult.data : null;
  const openInterview = (interviews ?? []).some((i) => ['proposed', 'confirmed', 'reschedule_requested'].includes(i.status));
  const canDecide = ['shortlisted', 'interview_scheduled', 'offer'].includes(a.status);
  const problem = typeof sp.problem === 'string' ? EMPLOYER_PROBLEMS[sp.problem] : undefined;

  return (
    <main className="wide">
      <p className="crumb">
        <Link href="/employer">← كل الوظايف</Link>
      </p>
      <section className="panel job-head">
        <span className="avatar round" aria-hidden="true">
          {a.candidate_display_name.trim().charAt(0)}
        </span>
        <div>
          <h1>{a.candidate_display_name}</h1>
          <p className="status">{appStatusLabel(a.status)}</p>
          <p className="facts">
            {a.city ?? 'مدينة غير محددة'} · قدّم {dateLabel(a.applied_at)}
            {a.contact_unlocked ? ' · بيانات التواصل مفتوحة' : ''}
          </p>
        </div>
      </section>
      {sp.moved ? (
        <p className="notice" role="status">
          اتنقل الطلب.
        </p>
      ) : null}
      {sp.interview ? (
        <p className="notice" role="status">
          بعتنا المواعيد للمرشح برسالة.
        </p>
      ) : null}
      {sp.cancelled ? (
        <p className="notice" role="status">
          الغينا المقابلة.
        </p>
      ) : null}
      {sp.attendance ? (
        <p className="notice" role="status">
          سجّلنا الحضور.
        </p>
      ) : null}
      {sp.decided ? (
        <p className="notice" role="status">
          سجّلنا القرار.
        </p>
      ) : null}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}

      <div className="split">
        <div className="split-side">
          <form action={addToPoolAction}>
            <input type="hidden" name="application" value={a.application_id} />
            <button className="button secondary" type="submit">
              احفظ في بنك المواهب
            </button>
          </form>
          {['under_review', 'shortlisted', 'interview_scheduled', 'offer', 'hired'].includes(a.status) ? (
            <p>
              <Link className="button secondary" href={`/employer/applications/${a.application_id}/offer`}>
                خطاب العرض
              </Link>
            </p>
          ) : null}
          {moves.length ? (
            <section aria-label="نقل الطلب">
              <h2>نقل الطلب</h2>
              {moves
                .filter((m) => m !== 'rejected')
                .map((m) => (
                  <form key={m} action={moveAction}>
                    <input type="hidden" name="id" value={a.application_id} />
                    <input type="hidden" name="to" value={m} />
                    <button className="button" type="submit">
                      {moveLabel(m)}
                    </button>
                  </form>
                ))}
              {moves.includes('rejected') ? (
                <details className="withdraw">
                  <summary>استبعاد</summary>
                  <form action={moveAction} className="form">
                    <input type="hidden" name="id" value={a.application_id} />
                    <input type="hidden" name="to" value="rejected" />
                    <label htmlFor="reason_code">سبب الاستبعاد</label>
                    <select id="reason_code" name="reason_code" required defaultValue="">
                      <option value="" disabled>
                        اختار السبب
                      </option>
                      {reasons.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label_ar}
                        </option>
                      ))}
                    </select>
                    <label htmlFor="note">ملاحظة (اختياري)</label>
                    <textarea id="note" name="note" maxLength={1000} rows={3} />
                    <p className="hint">المتقدم بيشوف إنه اتستبعد، مش السبب ولا الملاحظة.</p>
                    <button className="button secondary" type="submit">
                      أكّد الاستبعاد
                    </button>
                  </form>
                </details>
              ) : null}
            </section>
          ) : null}

          {['shortlisted', 'interview_scheduled', 'offer', 'hired'].includes(a.status) ? (
            <>
              <ContactBox id={a.application_id} unlocked={a.contact_unlocked} />
              <section aria-label="السيرة الذاتية">
                <h2>السيرة الذاتية</h2>
                {sp.cv ? (
                  <p className="error" role="alert">
                    {sp.cv === 'none' ? 'المرشح ما رفعش سيرة ذاتية.' : 'مقدرناش نفتح الملف دلوقتي. جرّب تاني.'}
                  </p>
                ) : null}
                <form action={`/employer/applications/${a.application_id}/cv`} method="post">
                  <p className="hint">فتحها بيتسجل، والمرشح بيشوف إنكم فتحتوها.</p>
                  <button className="button secondary" type="submit">
                    نزّل السيرة الذاتية
                  </button>
                </form>
              </section>
            </>
          ) : null}

          {['shortlisted', 'interview_scheduled'].includes(a.status) || (interviews ?? []).length > 0 ? (
            <section aria-label="المقابلات">
              <h2>المقابلات</h2>
              {interviews === null ? (
                <p className="error" role="alert">
                  مقدرناش نحمّل المقابلات دلوقتي.
                </p>
              ) : interviews.length === 0 ? (
                <p>لسه مفيش مقابلات.</p>
              ) : (
                <ul className="jobs">
                  {interviews.map((i) => (
                    <li key={i.id} className="job">
                      <p className="status">{interviewStatusLabel(i.status)}</p>
                      {i.scheduled ? <p>الميعاد: {dateTimeLabel(i.scheduled.start)}</p> : null}
                      {!i.scheduled
                        ? i.slots.map((s) => (
                            <p key={s.start} className="facts">
                              ميعاد مقترح: {dateTimeLabel(s.start)}
                            </p>
                          ))
                        : null}
                      {i.location ? <p className="facts">المكان: {i.location}</p> : null}
                      {['proposed', 'confirmed', 'reschedule_requested'].includes(i.status) ? (
                        <form action={interviewAction}>
                          <input type="hidden" name="app" value={a.application_id} />
                          <input type="hidden" name="id" value={i.id} />
                          <button className="button secondary" type="submit" name="op" value="cancel">
                            الغي المقابلة
                          </button>
                          {i.status === 'confirmed' ? (
                            <>
                              <button className="button" type="submit" name="op" value="attended">
                                حضر
                              </button>
                              <button className="button secondary" type="submit" name="op" value="no_show">
                                ماحضرش
                              </button>
                            </>
                          ) : null}
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {['shortlisted', 'interview_scheduled'].includes(a.status) && !openInterview ? (
                <details className="withdraw">
                  <summary>اقترح مواعيد مقابلة</summary>
                  <form action={proposeInterviewAction} className="form">
                    <input type="hidden" name="id" value={a.application_id} />
                    <p className="hint">اقترح لحد 3 مواعيد (بتوقيت القاهرة، كل ميعاد 4 ساعات بالكتير). المرشح بيختار ويأكد من رسالة SMS.</p>
                    {[1, 2, 3].map((n) => (
                      <div key={n}>
                        <label htmlFor={`start_${n}`}>بداية الميعاد {n}</label>
                        <input id={`start_${n}`} name={`start_${n}`} type="datetime-local" dir="ltr" />
                        <label htmlFor={`end_${n}`}>نهاية الميعاد {n}</label>
                        <input id={`end_${n}`} name={`end_${n}`} type="datetime-local" dir="ltr" />
                      </div>
                    ))}
                    <label htmlFor="location">مكان المقابلة</label>
                    <input id="location" name="location" type="text" maxLength={300} />
                    <button className="button" type="submit">
                      ابعت المواعيد
                    </button>
                  </form>
                </details>
              ) : null}
            </section>
          ) : null}

          {canDecide ? (
            <section aria-label="القرار النهائي">
              <details className="withdraw">
                <summary>قرار نهائي</summary>
                <form action={decisionAction} className="form">
                  <input type="hidden" name="id" value={a.application_id} />
                  <p className="hint">التعيين بيجدول تقييم الـ 90 يوم تلقائيًا (داخلي).</p>
                  <label htmlFor="decision">القرار</label>
                  <select id="decision" name="decision" defaultValue="hired">
                    <option value="hired">تعيين</option>
                    <option value="offer_declined">المرشح رفض العرض</option>
                    <option value="rejected">استبعاد</option>
                  </select>
                  <label htmlFor="start_date">تاريخ بداية الشغل (للتعيين)</label>
                  <input id="start_date" name="start_date" type="date" dir="ltr" />
                  <label htmlFor="targets_agreed">الأهداف المتفق عليها (اختياري)</label>
                  <textarea id="targets_agreed" name="targets_agreed" maxLength={1000} rows={2} />
                  <label htmlFor="decision_reason">سبب الاستبعاد (للاستبعاد بس)</label>
                  <select id="decision_reason" name="reason_code" defaultValue="">
                    <option value="">اختار السبب</option>
                    {reasons.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label_ar}
                      </option>
                    ))}
                  </select>
                  <button className="button" type="submit">
                    سجّل القرار
                  </button>
                </form>
              </details>
            </section>
          ) : null}
        </div>
        <div className="split-main">
          <section aria-label="الشروط">
            <h2>الشروط</h2>
            <p className="hint">الدرجات لسه مش محسوبة. ده اللي المتقدم قاله عن نفسه.</p>
            {a.checks?.length ? (
              <ul className="jobs">
                {a.checks.map((c) => (
                  <li key={c.requirement} className="job">
                    <p>
                      {c.requirement} ({c.kind === 'must' ? 'أساسي' : 'مفضّل'})
                    </p>
                    <p className="status">{checkLabel(c.result)}</p>
                    {c.evidence_text ? <p className="facts">{c.evidence_text}</p> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p>مفيش شروط.</p>
            )}
          </section>

          <section aria-label="الإجابات">
            <h2>الإجابات</h2>
            {a.answers?.length ? (
              <dl>
                {a.answers.map((x) => (
                  <div key={x.question_id}>
                    <dt>{x.prompt}</dt>
                    <dd>{typeof x.answer === 'boolean' ? (x.answer ? 'أيوه' : 'لأ') : String(x.answer ?? '')}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>مفيش إجابات.</p>
            )}
          </section>

          <section aria-label="السجل">
            <h2>السجل</h2>
            <ol>
              {(a.history ?? []).map((h) => (
                <li key={`${h.changed_at}-${h.to_status}`}>
                  {appStatusLabel(h.to_status)} — {WHO[h.changed_by_kind]} — {dateLabel(h.changed_at)}
                  {h.reason_code ? ` — ${reasonLabel(h.reason_code)}` : ''}
                  {h.note ? ` — ${h.note}` : ''}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </main>
  );
}
