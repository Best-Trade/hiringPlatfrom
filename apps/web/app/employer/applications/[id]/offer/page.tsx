import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../../lib/api';
import { getApplicationForCompany, unwrapForCompanyPage } from '../../../../../lib/company';
import { dateLabel, numberLabel } from '../../../../../lib/labels';
import { BASIS, listOffers, type Offer } from '../../../../../lib/post-hire';
import { requireStaffToken } from '../../../../../lib/staff-session';
import { withdrawOfferAction } from './actions';
import { OfferForm } from './offer-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'خطاب العرض — وظفني' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS: Record<Offer['status'], string> = {
  draft: 'مسودة',
  sent: 'اتبعت، مستنيين الرد',
  accepted: 'المرشح قبل العرض',
  declined: 'المرشح اعتذر',
  expired: 'انتهى من غير رد',
  withdrawn: 'اتسحب',
};

export default async function OfferPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const here = `/employer/applications/${id}/offer`;
  const token = await requireStaffToken(here);
  const application = unwrapForCompanyPage(await getApplicationForCompany(id, token), here);

  let offers: Offer[] | null = null;
  try {
    offers = unwrapForCompanyPage(await listOffers(id, token), here);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  // One offer is open at a time; a closed one leaves room for a new one.
  const open = offers?.find((o) => ['draft', 'sent', 'accepted'].includes(o.status)) ?? null;
  const past = offers?.filter((o) => o !== open) ?? [];

  return (
    <main className="wide">
      <p className="crumb">
        <Link href={`/employer/applications/${id}`}>← ملف المتقدم</Link>
      </p>
      <h1>خطاب عرض — {application.candidate_display_name}</h1>
      {sp.saved ? (
        <p className="notice" role="status">
          حفظنا المسودة.
        </p>
      ) : null}
      {sp.sent ? (
        <p className={sp.sent === 'nosms' ? 'error' : 'notice'} role="status">
          {sp.sent === 'nosms' ? 'العرض اتسجّل بس الرسالة ماراحتش. اسحبه وابعته تاني.' : 'بعتنا العرض للمرشح.'}
        </p>
      ) : null}
      {sp.withdrawn ? (
        <p className="notice" role="status">
          سحبنا العرض.
        </p>
      ) : null}
      {sp.problem ? (
        <p className="error" role="alert">
          مقدرناش نكمّل. جرّب تاني.
        </p>
      ) : null}

      {!offers ? (
        <p className="error" role="alert">
          مقدرناش نحمّل العرض دلوقتي. جرّب تاني.
        </p>
      ) : !open || open.status === 'draft' ? (
        <OfferForm key={open?.id ?? 'new'} applicationId={id} name={application.candidate_display_name} draft={open} />
      ) : (
        <section className="panel">
          <div className="row-head">
            <h2>{open.title}</h2>
            <span className="pill on">{STATUS[open.status]}</span>
          </div>
          <ul className="terms">
            <li>البداية: {dateLabel(open.start_date)}</li>
            <li>
              المرتب: {numberLabel(open.salary_amount)} جنيه ({BASIS[open.salary_basis]})
            </li>
            <li>المواعيد: {open.schedule_text}</li>
            {open.status === 'sent' && open.expires_at ? <li>العرض سارٍ لحد {dateLabel(open.expires_at)}</li> : null}
          </ul>
          {open.status === 'sent' ? (
            <details className="withdraw">
              <summary>سحب العرض</summary>
              <form action={withdrawOfferAction}>
                <input type="hidden" name="application_id" value={id} />
                <input type="hidden" name="offer_id" value={open.id} />
                <button className="button secondary" type="submit">
                  أيوه، اسحب العرض
                </button>
              </form>
            </details>
          ) : null}
        </section>
      )}

      {past.length ? (
        <section className="panel" aria-labelledby="past">
          <h2 id="past">عروض سابقة</h2>
          <ul className="rows">
            {past.map((o) => (
              <li key={o.id}>
                {o.title} — {STATUS[o.status]}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
