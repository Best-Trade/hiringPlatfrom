import Link from 'next/link';
import { ApiError } from '../../../lib/api';
import { auditActionLabel } from '../../../lib/audit-labels';
import { listMyApplications, unwrapForPage } from '../../../lib/candidate';
import { appealKindLabel, appealStatusLabel, dateLabel, dateTimeLabel } from '../../../lib/labels';
import { getDataAccess, getMyAppeals } from '../../../lib/privacy';
import { getConsents } from '../../../lib/profile';
import { requireAccessToken } from '../../../lib/session';
import { withdrawConsentAction } from './actions';
import { AppealForm, DeletionForm } from './forms';

const CONSENT_OUTCOME: Record<string, string> = {
  withdrawn: 'سحبنا الموافقة.',
  confirm: 'علّم على التأكيد الأول.',
  failed: 'مقدرناش نسحب الموافقة. جرّب تاني.',
};

export const dynamic = 'force-dynamic';
export const metadata = { title: 'بياناتي وخصوصيتي — منصة التوظيف بالدليل' };

const HERE = '/me/privacy';

async function load(token: string) {
  try {
    const [access, appeals, applications, consents] = await Promise.all([
      getDataAccess(token),
      getMyAppeals(token),
      listMyApplications(token),
      getConsents(token),
    ]);
    return {
      access: unwrapForPage(access, HERE),
      appeals: unwrapForPage(appeals, HERE),
      applications: unwrapForPage(applications, HERE),
      consents: unwrapForPage(consents, HERE),
    };
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return null;
  }
}

export default async function Privacy({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const outcome = CONSENT_OUTCOME[String((await searchParams).consent ?? '')];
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

          <h2>موافقاتي</h2>
          {outcome ? (
            <p className="notice" role="status">
              {outcome}
            </p>
          ) : null}
          {data.consents.every((c) => c.withdrawn_at) ? <p className="hint">مفيش موافقات سارية.</p> : null}
          {data.consents
            .filter((c) => !c.withdrawn_at)
            .map((c) => (
              <form key={c.id} action={withdrawConsentAction} className="form job">
                <input type="hidden" name="id" value={c.id} />
                <p>
                  {c.purpose_label_ar} — من {dateLabel(c.granted_at)}
                </p>
                <label className="choice">
                  <input type="checkbox" name="confirm" required /> فاهم إن سحب الموافقة نهائي
                </label>
                <button className="button secondary" type="submit">
                  اسحب الموافقة
                </button>
              </form>
            ))}

          <h2>مسح بياناتي</h2>
          <DeletionForm />
        </>
      )}
    </main>
  );
}
