import { getVerification, loadForPage } from '../../../lib/company';
import { dateLabel, verificationLabel } from '../../../lib/labels';
import { Flash, Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';
import { requestVerificationAction } from '../account-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'التوثيق — منصة التوظيف بالدليل' };

const DOCS: Record<string, string> = { commercial_register: 'السجل التجاري', tax_card: 'البطاقة الضريبية' };

export default async function VerificationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const here = '/employer/verification';
  const token = await requireStaffToken(here);
  const { data: v, forbidden } = await loadForPage(getVerification(token), here);
  const sp = await searchParams;
  return (
    <main>
      <h1>توثيق الشركة</h1>
      <Flash sp={sp} done={{ requested: 'بعتنا طلب التوثيق للمراجعة.' }} />
      {!v ? (
        <Unavailable here={here} forbidden={forbidden} what="حالة التوثيق" />
      ) : (
        <>
          <p className="status">{verificationLabel(v.verification)}</p>
          {v.expires_at ? <p>التوثيق ساري لحد {dateLabel(v.expires_at)}.</p> : null}
          <h2>المستندات</h2>
          {v.documents.length === 0 ? (
            <p>لسه مفيش مستندات مرفوعة. رفع المستندات (السجل التجاري والبطاقة الضريبية) بيتم من خدمة الملفات وهتتاح قريب.</p>
          ) : (
            <ul>
              {v.documents.map((d) => (
                <li key={d.doc_type}>
                  {DOCS[d.doc_type] ?? d.doc_type}: {d.status} — {dateLabel(d.uploaded_at)}
                  {d.note ? ` — ${d.note}` : ''}
                </li>
              ))}
            </ul>
          )}
          {['not_submitted', 'needs_correction'].includes(v.verification) ? (
            <form action={requestVerificationAction}>
              <button className="button" type="submit">
                اطلب التوثيق
              </button>
            </form>
          ) : null}
        </>
      )}
    </main>
  );
}
