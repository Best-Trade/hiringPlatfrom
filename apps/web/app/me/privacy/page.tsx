import Link from 'next/link';
import { ApiError } from '../../../lib/api';
import { auditActionLabel } from '../../../lib/audit-labels';
import { listMyApplications, unwrapForPage } from '../../../lib/candidate';
import { appealKindLabel, appealStatusLabel, dateLabel, dateTimeLabel } from '../../../lib/labels';
import { getDataAccess, getMyAppeals } from '../../../lib/privacy';
import { requireAccessToken } from '../../../lib/session';
import { AppealForm, DeletionForm } from './forms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'بياناتي وخصوصيتي — منصة التوظيف بالدليل' };

const HERE = '/me/privacy';

async function load(token: string) {
  try {
    const [access, appeals, applications] = await Promise.all([getDataAccess(token), getMyAppeals(token), listMyApplications(token)]);
    return {
      access: unwrapForPage(access, HERE),
      appeals: unwrapForPage(appeals, HERE),
      applications: unwrapForPage(applications, HERE),
    };
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return null;
  }
}

export default async function Privacy() {
  const data = await load(await requireAccessToken(HERE));
  return (
    <main>
      <h1>بياناتي وخصوصيتي</h1>
      <p className="crumb">
        <Link href="/me/applications">طلباتي</Link>
      </p>
      {!data ? (
        <p className="error" role="alert">
          مقدرناش نحمّل الصفحة دلوقتي. جرّب تاني.
        </p>
      ) : (
        <>
          <h2>مين شاف بياناتي</h2>
          {data.access.length === 0 ? (
            <p className="hint">لسه مفيش شركة فتحت بياناتك.</p>
          ) : (
            <ul aria-label="مين شاف بياناتي">
              {data.access.map((a, i) => (
                <li key={i}>
                  {a.company_name} — {auditActionLabel(a.action)} — {dateTimeLabel(a.at)}
                </li>
              ))}
            </ul>
          )}

          <h2>نسخة من بياناتي</h2>
          <form action="/me/privacy/export" method="post">
            <button className="button secondary" type="submit">
              نزّل كل بياناتي
            </button>
          </form>

          <h2>الاعتراضات</h2>
          {data.appeals.length > 0 ? (
            <ul aria-label="اعتراضاتي">
              {data.appeals.map((a) => (
                <li key={a.id}>
                  {appealKindLabel(a.kind)} — {appealStatusLabel(a.status)} — {dateLabel(a.created_at)}
                  {a.resolution_note ? ` — ${a.resolution_note}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
          {data.applications.length > 0 ? (
            <AppealForm applications={data.applications.map((a) => ({ id: a.id, title: a.job.title }))} />
          ) : (
            <p className="hint">الاعتراض بيكون على طلب قدّمته.</p>
          )}

          <h2>مسح بياناتي</h2>
          <DeletionForm />
        </>
      )}
    </main>
  );
}
