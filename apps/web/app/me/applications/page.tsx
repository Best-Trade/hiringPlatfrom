import Link from 'next/link';
import { ApiError } from '../../../lib/api';
import { getMyQuota, listMyApplications, unwrapForPage, type MyApplication } from '../../../lib/candidate';
import { dateLabel, numberLabel } from '../../../lib/labels';
import { requireAccessToken } from '../../../lib/session';
import { logout, withdraw } from './actions';
import { Progress } from './progress';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'طلباتي — وظفني' };

type Params = Record<string, string | string[] | undefined>;
const PROBLEMS: Record<string, string> = {
  not_withdrawable: 'الطلب ده مينفعش يتسحب في حالته الحالية.',
  failed: 'مقدرناش نسحب الطلب. جرّب تاني.',
  bad_request: 'الطلب مش صح.',
};

export default async function MyApplications({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const here = '/me/applications';
  const token = await requireAccessToken(here);

  let items: MyApplication[] | null = null;
  let quota: { used: number; weekly_limit: number; resets_at: string | null } | null = null;
  try {
    items = unwrapForPage(await listMyApplications(token), here);
    const q = await getMyQuota(token);
    quota = q.ok ? q.data : null;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    console.error(JSON.stringify({ event: 'applications_load_failed', reason: e.message, status: e.status }));
  }

  const problem = typeof sp.problem === 'string' ? PROBLEMS[sp.problem] : undefined;
  const show = sp.show === 'open' || sp.show === 'ended' ? sp.show : 'all';
  const ended = (a: MyApplication) => ['hired', 'rejected', 'offer_declined', 'withdrawn', 'job_closed'].includes(a.status);
  const shown = items?.filter((a) => show === 'all' || ended(a) === (show === 'ended')) ?? [];
  const tabs = [
    { key: 'all', label: 'الكل', count: items?.length ?? 0 },
    { key: 'open', label: 'شغّالة', count: items?.filter((a) => !ended(a)).length ?? 0 },
    { key: 'ended', label: 'منتهية', count: items?.filter(ended).length ?? 0 },
  ];
  return (
    <main>
      <h1>طلباتي</h1>
      <p className="crumb">
        <Link href="/me/onboarding">استلامي</Link> · <Link href="/me/profile">ملفي</Link> · <Link href="/me/privacy">بياناتي وخصوصيتي</Link>
      </p>
      {sp.applied ? (
        <p className="notice" role="status">
          الطلب اتبعت. هتلاقيه هنا وتتابع حالته.
        </p>
      ) : null}
      {sp.withdrawn ? (
        <p className="notice" role="status">
          سحبنا الطلب.
        </p>
      ) : null}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
      {quota ? (
        <p className="quota">
          حصتك الأسبوعية: {numberLabel(quota.used)} من {numberLabel(quota.weekly_limit)}
          {dateLabel(quota.resets_at) ? ` — بتتجدد ${dateLabel(quota.resets_at)}` : ''}
        </p>
      ) : null}

      {!items ? (
        <section className="state" role="alert">
          <p>مقدرناش نحمّل طلباتك دلوقتي. جرّب تاني.</p>
          <Link className="button" href={here}>
            حاول تاني
          </Link>
        </section>
      ) : items.length === 0 ? (
        <section className="state" aria-live="polite">
          <p>لسه ما قدّمتش على أي وظيفة.</p>
          <Link className="button" href="/jobs">
            شوف الوظايف
          </Link>
        </section>
      ) : (
        <>
          <nav className="filters" aria-label="حالة الطلبات">
            {tabs.map((t) => (
              <Link key={t.key} href={t.key === 'all' ? here : `${here}?show=${t.key}`} aria-current={show === t.key ? 'page' : undefined}>
                {t.label} ({numberLabel(t.count)})
              </Link>
            ))}
          </nav>
          {shown.length === 0 ? <p className="hint">مفيش طلبات هنا.</p> : null}
          <ul className="plain" aria-label="طلباتك">
            {shown.map((a) => (
              <li key={a.id} className="job">
                <h2>
                  <Link href={`/jobs/${encodeURIComponent(a.job.slug)}`}>{a.job.title}</Link>
                </h2>
                <p className="company">{a.job.company_name ?? 'شركة غير معلنة'}</p>
                <p className="status">{a.status_label_ar}</p>
                <Progress status={a.status} />
                {a.submitted_at ? <p className="facts">اتبعت {dateLabel(a.submitted_at)}</p> : null}
                <p className="crumb">
                  <Link href={`/me/applications/${a.id}/talent-pool`}>بنك مواهب الشركة</Link>
                </p>
                {a.can_withdraw ? (
                  <details className="withdraw">
                    <summary>سحب الطلب</summary>
                    <p>لو سحبت الطلب، الحصة مش هترجع. متأكد؟</p>
                    <form action={withdraw}>
                      <input type="hidden" name="id" value={a.id} />
                      <button className="button secondary" type="submit">
                        أيوه، اسحب الطلب
                      </button>
                    </form>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
      <form action={logout}>
        <button className="button secondary" type="submit">
          خروج
        </button>
      </form>
    </main>
  );
}
