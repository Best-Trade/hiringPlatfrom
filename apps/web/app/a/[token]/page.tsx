import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { absenceResponseLabel, candidateDateTimeLabel } from '../../../lib/labels';
import { ABSENCE_RESPONSES, getAbsenceLink, isLinkToken, type AbsenceLinkView } from '../../../lib/links';
import { absenceAnswer } from './actions';

export const dynamic = 'force-dynamic';
// The address holds the credential: keep it out of search engines and out of any Referer header (rule K2).
export const metadata = {
  title: 'ردّك على الغياب — منصة التوظيف بالدليل',
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};

type Params = Record<string, string | string[] | undefined>;
const PROBLEMS: Record<string, string> = {
  choose_response: 'اختار رد من القايمة.',
  already_answered: 'إنت رديت قبل كده.',
  response_window_closed: 'مهلة الرد خلصت.',
  note_too_long: 'الملاحظة طويلة أوي (500 حرف بالكتير).',
  failed: 'حصل خطأ ومقدرناش نكمّل. جرّب تاني.',
};

export default async function AbsencePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Params> }) {
  const { token } = await params;
  const sp = await searchParams;
  if (!isLinkToken(token)) notFound();
  const here = `/a/${token}`;

  let view: AbsenceLinkView | null = null;
  try {
    const r = await getAbsenceLink(token);
    if (r.ok) view = r.data;
    else if (r.problem.status === 410 || r.problem.status === 404) notFound();
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    console.error(JSON.stringify({ event: 'absence_link_load_failed', reason: e.message, status: e.status })); // never the token
  }

  if (!view) {
    return (
      <main>
        <h1>ردّك على الغياب</h1>
        <section className="state" role="alert">
          <p>مقدرناش نحمّل الصفحة دلوقتي. جرّب تاني.</p>
          <Link className="button" href={here}>
            حاول تاني
          </Link>
        </section>
      </main>
    );
  }

  const problem = typeof sp.problem === 'string' ? (PROBLEMS[sp.problem] ?? PROBLEMS.failed) : undefined;
  return (
    <main>
      <h1>ردّك على الغياب عن المقابلة</h1>
      <p className="company">
        {view.job_title} — {view.company_name}
      </p>
      <dl className="facts-list">
        {view.interview_start ? (
          <div>
            <dt>ميعاد المقابلة</dt>
            <dd>{candidateDateTimeLabel(view.interview_start)}</dd>
          </div>
        ) : null}
        {view.open && view.response_due_at ? (
          <div>
            <dt>آخر ميعاد للرد</dt>
            <dd>{candidateDateTimeLabel(view.response_due_at)}</dd>
          </div>
        ) : null}
      </dl>
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}

      {view.answered ? (
        <p className="notice" role="status">
          ردّك اتسجّل. شكرًا.
        </p>
      ) : !view.open ? (
        <p className="hint">الوقت المتاح للرد خلص.</p>
      ) : (
        <form action={absenceAnswer} className="form" noValidate>
          <input type="hidden" name="token" value={token} />
          <p className="hint">الشركة سجلت إنك ماحضرتش المقابلة. ردّك مش هيأثر على حصة التقديم.</p>
          <fieldset>
            <legend>إيه اللي حصل؟</legend>
            <div className="choices stacked">
              {ABSENCE_RESPONSES.map((r) => (
                <label key={r} className="choice">
                  <input type="radio" name="response" value={r} /> {absenceResponseLabel(r)}
                </label>
              ))}
            </div>
          </fieldset>
          <label htmlFor="note">ملاحظة (اختياري)</label>
          <textarea id="note" name="note" rows={3} maxLength={500} />
          <button className="button" type="submit">
            ابعت ردّي
          </button>
        </form>
      )}
    </main>
  );
}
