import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { getInterviewLink, isLinkToken, type InterviewLinkView } from '../../../lib/links';
import { candidateDateTimeLabel, candidateInterviewStatusLabel, slotLabel } from '../../../lib/labels';
import { interviewAction } from './actions';

export const dynamic = 'force-dynamic';
// The address holds the credential: keep it out of search engines and out of any Referer header (rule K2).
export const metadata = {
  title: 'مقابلتك — وظفني',
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};

type Params = Record<string, string | string[] | undefined>;
const DONE: Record<string, string> = {
  confirm: 'الميعاد اتأكد. الشركة اتبلّغت.',
  reschedule: 'بلّغنا الشركة إن الميعاد مش مناسب. هيبعتولك ميعاد جديد لو اتفق.',
  decline: 'سجّلنا اعتذارك عن المقابلة. الشركة اتبلّغت.',
  apologize: 'سجّلنا اعتذارك عن المقابلة. الشركة اتبلّغت.',
};
const PROBLEMS: Record<string, string> = {
  choose_slot: 'اختار ميعاد الأول.',
  confirm_deadline_passed: 'آخر ميعاد للتأكيد عدّى.',
  slot_passed: 'الميعاد ده عدّى. اختار ميعاد تاني.',
  interview_not_open: 'المقابلة دي مابقتش مفتوحة للتعديل.',
  invalid_slot: 'اختار ميعاد من المواعيد المعروضة.',
  apology_window_closed: 'الاعتذار من اللينك متاح لحد ساعتين قبل المقابلة. كلّم الشركة مباشرة.',
  note_too_long: 'الملاحظة طويلة أوي (500 حرف بالكتير).',
  failed: 'حصل خطأ ومقدرناش نكمّل. جرّب تاني.',
};

export default async function InterviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Params>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  if (!isLinkToken(token)) notFound();
  const here = `/i/${token}`;

  let view: InterviewLinkView | null = null;
  try {
    const r = await getInterviewLink(token);
    if (r.ok) view = r.data;
    else if (r.problem.status === 410 || r.problem.status === 404) notFound();
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    console.error(JSON.stringify({ event: 'interview_link_load_failed', reason: e.message, status: e.status })); // never the token
  }

  if (!view) {
    return (
      <main>
        <h1>مقابلتك</h1>
        <section className="state" role="alert">
          <p>مقدرناش نحمّل بيانات المقابلة دلوقتي. جرّب تاني.</p>
          <Link className="button" href={here}>
            حاول تاني
          </Link>
        </section>
      </main>
    );
  }

  const open = view.status === 'proposed' || view.status === 'reschedule_requested';
  const done = typeof sp.done === 'string' ? DONE[sp.done] : undefined;
  const problem = typeof sp.problem === 'string' ? (PROBLEMS[sp.problem] ?? PROBLEMS.failed) : undefined;

  return (
    <main className="card-page">
      <h1>مقابلة: {view.job_title}</h1>
      <p className="company">{view.company_name}</p>
      <p className="status">{candidateInterviewStatusLabel(view.status)}</p>
      {done ? (
        <p className="notice" role="status">
          {done}
        </p>
      ) : null}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
      <dl className="facts-list">
        <div>
          <dt>المكان</dt>
          <dd>{view.location}</dd>
        </div>
        {view.status === 'confirmed' && view.scheduled ? (
          <div>
            <dt>الميعاد المتأكد</dt>
            <dd>{slotLabel(view.scheduled)}</dd>
          </div>
        ) : null}
        {open && view.confirm_deadline ? (
          <div>
            <dt>آخر ميعاد للتأكيد</dt>
            <dd>{candidateDateTimeLabel(view.confirm_deadline)}</dd>
          </div>
        ) : null}
      </dl>

      {open ? (
        <>
          {view.status === 'reschedule_requested' ? (
            <p className="hint">طلبت ميعاد تاني والشركة اتبلّغت. لسه تقدر تختار واحد من المواعيد دي.</p>
          ) : null}
          <form action={interviewAction} className="form" noValidate>
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="kind" value="confirm" />
            <fieldset>
              <legend>اختار ميعاد</legend>
              <div className="choices stacked">
                {view.slots.map((s, i) => (
                  <label key={`${s.start}-${i}`} className="choice">
                    <input type="radio" name="slot" value={i} defaultChecked={view.slots.length === 1} /> {slotLabel(s)}
                  </label>
                ))}
              </div>
            </fieldset>
            <button className="button" type="submit">
              أكّد الميعاد
            </button>
          </form>

          {view.status === 'proposed' ? (
            <details className="withdraw">
              <summary>الميعاد مش مناسب</summary>
              <form action={interviewAction} className="form" noValidate>
                <input type="hidden" name="token" value={token} />
                <input type="hidden" name="kind" value="reschedule" />
                <label htmlFor="suggested">ميعاد يناسبك (اختياري)</label>
                <textarea id="suggested" name="text" rows={3} maxLength={500} />
                <button className="button secondary" type="submit">
                  ابعت للشركة
                </button>
              </form>
            </details>
          ) : null}

          <details className="withdraw">
            <summary>مش هقدر أحضر</summary>
            <form action={interviewAction} className="form" noValidate>
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="kind" value="decline" />
              <p>لو اعتذرت، الشركة هتتبلّغ والمقابلة هتتلغي. متأكد؟</p>
              <label htmlFor="decline-reason">السبب (اختياري)</label>
              <textarea id="decline-reason" name="text" rows={3} maxLength={500} />
              <button className="button secondary" type="submit">
                أيوه، هعتذر
              </button>
            </form>
          </details>
        </>
      ) : null}

      {view.status === 'confirmed' ? (
        view.can_apologize ? (
          <details className="withdraw">
            <summary>أعتذر عن المقابلة</summary>
            <form action={interviewAction} className="form" noValidate>
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="kind" value="apologize" />
              <p>الاعتذار مجاني ومش بيأثر على حصة التقديم. الشركة هتتبلّغ. متأكد؟</p>
              <label htmlFor="apology-reason">السبب (اختياري)</label>
              <textarea id="apology-reason" name="text" rows={3} maxLength={500} />
              <button className="button secondary" type="submit">
                أيوه، أعتذر
              </button>
            </form>
          </details>
        ) : (
          <p className="hint">الاعتذار من اللينك اتقفل لقرب الميعاد. لو مش هتقدر تحضر كلّم الشركة مباشرة.</p>
        )
      ) : null}
    </main>
  );
}
