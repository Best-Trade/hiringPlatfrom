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
export const metadata = { title: 'بياناتي وخصوصيتي — وظفني' };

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
      <h1>موافقاتي وبياناتي</h1>
      <p>كل موافقة لغرض واحد. تقدر تسحبها في أي وقت، والسحب بيتنفذ فورًا.</p>
      <p className="crumb">
        <Link href="/me/applications">طلباتي</Link> · <Link href="/me/profile">ملفي</Link>
      </p>
      {!data ? (
        <p className="error" role="alert">
          مقدرناش نحمّل الصفحة دلوقتي. جرّب تاني.
        </p>
      ) : (
        <>
          <section className="panel" aria-labelledby="consents">
            <h2 id="consents">موافقاتي</h2>
            {outcome ? (
              <p className="notice" role="status">
                {outcome}
              </p>
            ) : null}
            {data.consents.every((c) => c.withdrawn_at) ? <p className="hint">مفيش موافقات سارية.</p> : null}
            <ul className="rows">
              {data.consents.map((c) => (
                <li key={c.id}>
                  <div className="row-head">
                    <div>
                      <h3>{c.purpose_label_ar}</h3>
                      <p className="hint">
                        من {dateLabel(c.granted_at)}
                        {c.withdrawn_at ? ` — اتسحبت ${dateLabel(c.withdrawn_at)}` : ''}
                      </p>
                    </div>
                    <span className={c.withdrawn_at ? 'pill off' : 'pill on'}>{c.withdrawn_at ? 'مسحوبة' : 'مفعّلة'}</span>
                  </div>
                  {c.withdrawn_at ? null : (
                    <form action={withdrawConsentAction} className="inline-form">
                      <input type="hidden" name="id" value={c.id} />
                      <label className="choice">
                        <input type="checkbox" name="confirm" required /> فاهم إن سحب الموافقة نهائي
                      </label>
                      <button className="button secondary danger" type="submit">
                        اسحب الموافقة
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="panel" aria-labelledby="viewed">
            <h2 id="viewed">مين شاف بياناتي</h2>
            {data.access.length === 0 ? (
              <p className="hint">لسه مفيش شركة فتحت بياناتك.</p>
            ) : (
              <ul className="rows table" aria-label="مين شاف بياناتي">
                {data.access.map((a, i) => (
                  <li key={i}>
                    <strong>{a.company_name}</strong>
                    <span>{auditActionLabel(a.action)}</span>
                    <span className="hint">{dateTimeLabel(a.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="pair">
            <section className="panel" aria-labelledby="copy">
              <h2 id="copy">نزّل نسخة من بياناتي</h2>
              <p>ملف فيه بروفايلك وطلباتك وموافقاتك.</p>
              <form action="/me/privacy/export" method="post" className="form">
                <button className="button secondary" type="submit">
                  نزّل كل بياناتي
                </button>
              </form>
            </section>
            <section className="panel danger-zone" aria-labelledby="erase">
              <h2 id="erase">امسح ملفي</h2>
              <p>بيتنفذ خلال 30 يوم، وطلباتك المفتوحة هتتسحب.</p>
              <DeletionForm />
            </section>
          </div>

          <section className="panel" aria-labelledby="appeals">
            <h2 id="appeals">الاعتراضات</h2>
            {data.appeals.length > 0 ? (
              <ul className="rows" aria-label="اعتراضاتي">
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
          </section>
        </>
      )}
    </main>
  );
}
