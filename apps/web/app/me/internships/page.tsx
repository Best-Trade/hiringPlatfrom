import Link from 'next/link';
import { ApiError } from '../../../lib/api';
import { unwrapForPage } from '../../../lib/candidate';
import {
  APPLICATION_STATUS,
  myInternApplications,
  myPlacements,
  PLACEMENT_STATUS,
  STIPEND_STATUS,
  type Placement,
} from '../../../lib/internships';
import { dateLabel, numberLabel } from '../../../lib/labels';
import { requireAccessToken } from '../../../lib/session';
import { acceptTermsAction, stipendAction, workAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'تدريبي — وظفني' };

const HERE = '/me/internships';
const DONE: Record<string, string> = {
  terms: 'تمام، التدريب بدأ.',
  received: 'سجّلنا إن المكافأة وصلت.',
  reported: 'سجّلنا البلاغ وهنراجعه.',
  work: 'بعتنا تسليمك للمدرب.',
};

async function load(token: string) {
  try {
    const [a, p] = await Promise.all([myInternApplications(token), myPlacements(token)]);
    return { applications: unwrapForPage(a, HERE), placements: unwrapForPage(p, HERE) };
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return null;
  }
}

function Terms({ p }: { p: Placement }) {
  const total = p.stipends.reduce((sum, s) => sum + s.amount, 0);
  return (
    <ul className="terms">
      <li>
        من {dateLabel(p.starts_on)} لـ {dateLabel(p.ends_on)}
      </li>
      <li>
        <strong>المكافأة: {numberLabel(p.stipend_monthly)} جنيه في الشهر</strong>
      </li>
      <li>الدفعات: {p.stipends.map((s) => `${numberLabel(s.amount)} يوم ${dateLabel(s.due_on)}`).join(' · ')}</li>
      <li>
        <strong>الإجمالي: {numberLabel(total)} جنيه</strong>
      </li>
    </ul>
  );
}

export default async function MyInternships({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const data = await load(await requireAccessToken(HERE));
  const done = typeof sp.done === 'string' ? DONE[sp.done] : undefined;
  return (
    <main className="card-page">
      <h1>تدريبي</h1>
      <p className="crumb">
        <Link href="/internships">شوف التدريبات</Link>
      </p>
      {sp.applied ? (
        <p className="notice" role="status">
          طلبك اتبعت.
        </p>
      ) : null}
      {done ? (
        <p className="notice" role="status">
          {done}
        </p>
      ) : null}
      {sp.problem ? (
        <p className="error" role="alert">
          {sp.problem === 'work' ? 'اكتب اسم التسليم ولينك يبدأ بـ https.' : 'مقدرناش نكمّل. جرّب تاني.'}
        </p>
      ) : null}
      {!data ? (
        <p className="error" role="alert">
          مقدرناش نحمّل تدريباتك دلوقتي. جرّب تاني.
        </p>
      ) : (
        <>
          {data.placements.map((p) => (
            <section key={p.id} className={`panel ${p.status === 'pending_terms' ? 'decision' : ''}`}>
              {p.status === 'pending_terms' ? (
                <>
                  <h2>اتقبلت! راجع الشروط قبل ما تبدأ</h2>
                  <Terms p={p} />
                  <form action={acceptTermsAction} className="form">
                    <input type="hidden" name="id" value={p.id} />
                    <button className="button" type="submit">
                      موافق، أبدأ
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <div className="row-head">
                    <h2>تدريبك</h2>
                    <span className="pill on">{PLACEMENT_STATUS[p.status]}</span>
                  </div>
                  <Terms p={p} />
                  <h3>المكافآت</h3>
                  <ul className="rows">
                    {p.stipends.map((s) => (
                      <li key={s.id} className="row-head">
                        <p>
                          دفعة {numberLabel(s.period_no)}: {numberLabel(s.amount)} جنيه — {STIPEND_STATUS[s.status] ?? s.status}
                        </p>
                        {s.status === 'due' || s.status === 'marked_paid' ? (
                          <form action={stipendAction} className="inline-form">
                            <input type="hidden" name="id" value={s.id} />
                            <button className="button secondary" type="submit" name="received" value="yes">
                              وصلتني
                            </button>
                            {s.status === 'marked_paid' ? (
                              <button className="button secondary danger" type="submit" name="received" value="no">
                                ما وصلتش
                              </button>
                            ) : null}
                          </form>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {p.status === 'active' ? (
                    <form action={workAction} className="form">
                      <input type="hidden" name="id" value={p.id} />
                      <h3>سلّم شغلك</h3>
                      <label htmlFor={`t-${p.id}`}>اسم التسليم</label>
                      <input id={`t-${p.id}`} name="title" type="text" maxLength={200} />
                      <label htmlFor={`l-${p.id}`}>اللينك (https)</label>
                      <input id={`l-${p.id}`} name="link" type="text" dir="ltr" maxLength={500} />
                      <button className="button" type="submit">
                        ابعت للمدرب
                      </button>
                    </form>
                  ) : null}
                  {p.deliverables.length ? (
                    <ul className="rows">
                      {p.deliverables.map((d) => (
                        <li key={d.id}>
                          {d.title} — {d.accepted === null ? 'مستني المراجعة' : d.accepted ? 'اتقبل' : 'محتاج تعديل'}
                          {d.mentor_feedback ? `: ${d.mentor_feedback}` : ''}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
            </section>
          ))}
          <h2>طلباتي</h2>
          {data.applications.length === 0 ? (
            <p className="hint">لسه ما قدّمتش على تدريب.</p>
          ) : (
            <ul className="panel rows" aria-label="طلبات التدريب">
              {data.applications.map((a) => (
                <li key={a.id}>
                  {APPLICATION_STATUS[a.status]} — {dateLabel(a.created_at)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </main>
  );
}
