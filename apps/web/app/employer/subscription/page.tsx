import { getSubscription, loadForPage } from '../../../lib/company';
import { dateLabel, numberLabel, subscriptionStatusLabel } from '../../../lib/labels';
import { Flash, Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';
import { cancelSubscriptionAction } from '../account-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'الاشتراك — منصة التوظيف بالدليل' };

export default async function SubscriptionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const here = '/employer/subscription';
  const token = await requireStaffToken(here);
  const { data: s, forbidden } = await loadForPage(getSubscription(token), here);
  const sp = await searchParams;
  const lapsed = s && (s.status === 'lapsed' || s.status === 'deleted');
  return (
    <main>
      <h1>الاشتراك</h1>
      <Flash sp={sp} done={{ cancelled: 'وقّفنا التجديد. الاشتراك بيفضل شغال لحد آخر الفترة.' }} />
      {!s ? (
        <Unavailable here={here} forbidden={forbidden} what="الاشتراك" />
      ) : (
        <>
          <p className="status">
            {s.plan.name_ar} — {subscriptionStatusLabel(s.status)}
            {s.founding_partner ? ' (شريك مؤسس)' : ''}
          </p>
          {lapsed ? (
            <p className="notice" role="status">
              الاشتراك انتهى. الوظايف المنشورة بتفضل ظاهرة، لكن مينفعش تنشر جديد لحد ما تجدد. كلّم فريق الدعم للتجديد.
            </p>
          ) : null}
          <p>الفترة بتخلص: {dateLabel(s.current_period_end)}</p>
          {s.cancelled_at ? <p>التجديد موقوف من {dateLabel(s.cancelled_at)}.</p> : null}
          <h2>حدود الباقة</h2>
          <ul>
            {s.plan.max_open_jobs !== undefined ? <li>وظايف مفتوحة: {numberLabel(s.plan.max_open_jobs)}</li> : null}
            {s.plan.max_team_members !== undefined ? <li>أعضاء الفريق: {numberLabel(s.plan.max_team_members)}</li> : null}
            {s.plan.monthly_applicants_limit !== undefined ? (
              <li>متقدمين في الشهر: {numberLabel(s.plan.monthly_applicants_limit)}</li>
            ) : null}
            {s.plan.monthly_sms_limit !== undefined ? <li>رسائل SMS في الشهر: {numberLabel(s.plan.monthly_sms_limit)}</li> : null}
          </ul>
          {!s.cancelled_at && !lapsed ? (
            <details className="withdraw">
              <summary>إيقاف التجديد</summary>
              <p>الاشتراك هيفضل شغال لحد آخر الفترة وبعدها مش هيتجدد. متأكد؟</p>
              <form action={cancelSubscriptionAction}>
                <button className="button secondary" type="submit">
                  أيوه، وقّف التجديد
                </button>
              </form>
            </details>
          ) : null}
        </>
      )}
    </main>
  );
}
