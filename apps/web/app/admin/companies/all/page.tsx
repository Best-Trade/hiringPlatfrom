import Link from 'next/link';
import {
  getAdminCompanies,
  getPlans,
  listCompanyDocuments,
  type AdminCompany,
  type CompanyDocument,
  type Plan,
} from '../../../../lib/admin';
import { loadForAdmin } from '../../../../lib/admin-page';
import { ApiError } from '../../../../lib/api';
import { DOCUMENT_STATUS, DOCUMENT_TYPES } from '../../../../lib/documents';
import { dateLabel, SUBSCRIPTION_LABELS, VERIFICATION_LABELS, VERIFICATION_REASONS } from '../../../../lib/labels';
import { Outcome } from '../../outcome';
import { callAction, paymentAction, trialAction, verificationAction } from './actions';
import { SetupLinkForm } from './setup-link';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'كل الشركات — وظفني', robots: { index: false, follow: false } };

async function plansOrNone(): Promise<Plan[]> {
  try {
    const r = await getPlans();
    return r.ok ? r.data : [];
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return [];
  }
}

/** The documents of each company waiting for a decision. */
async function documentsOf(companies: AdminCompany[]): Promise<Map<string, CompanyDocument[]>> {
  const waiting = companies.filter((c) => c.verification === 'pending');
  const lists = await Promise.all(waiting.map((c) => loadForAdmin('/admin/companies/all', (t) => listCompanyDocuments(c.id, t))));
  return new Map(waiting.map((c, i) => [c.id, lists[i] ?? []]));
}

function PlanSelect({ id, plans }: { id: string; plans: Plan[] }) {
  return (
    <>
      <label htmlFor={id}>الباقة</label>
      <select id={id} name="plan" defaultValue="growth">
        {plans.map((p) => (
          <option key={p.code} value={p.code}>
            {p.name_ar}
          </option>
        ))}
      </select>
    </>
  );
}

function Verification({ c, documents }: { c: AdminCompany; documents: CompanyDocument[] }) {
  return (
    <details className="withdraw">
      <summary>مراجعة التوثيق</summary>
      {documents.length === 0 ? <p className="hint">مفيش مستندات.</p> : null}
      {documents.map((d) => (
        <form key={d.id} action={`/admin/companies/documents/${d.id}`} method="post" className="form">
          <button className="button secondary" type="submit">
            نزّل {DOCUMENT_TYPES[d.doc_type] ?? d.doc_type} — {DOCUMENT_STATUS[d.status] ?? d.status} — {dateLabel(d.created_at)}
          </button>
        </form>
      ))}
      <form action={callAction} className="form">
        <input type="hidden" name="id" value={c.id} />
        <label htmlFor={`ph-${c.id}`}>الرقم اللي اتصلت بيه</label>
        <input id={`ph-${c.id}`} name="phone" type="tel" dir="ltr" required />
        <label htmlFor={`res-${c.id}`}>نتيجة المكالمة</label>
        <select id={`res-${c.id}`} name="result" defaultValue="passed">
          <option value="passed">نجحت</option>
          <option value="failed">فشلت</option>
          <option value="no_answer">محدش رد</option>
        </select>
        <button className="button secondary" type="submit">
          سجّل المكالمة
        </button>
      </form>
      <form action={verificationAction} className="form">
        <input type="hidden" name="id" value={c.id} />
        <label htmlFor={`why-${c.id}`}>السبب (لو مش هتوثّقها)</label>
        <select id={`why-${c.id}`} name="reason_code" defaultValue="">
          <option value="">اختار السبب</option>
          {Object.entries(VERIFICATION_REASONS).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <button className="button" type="submit" name="decision" value="verified">
          وثّق الشركة
        </button>
        <button className="button secondary" type="submit" name="decision" value="needs_correction">
          اطلب تصحيح
        </button>
        <button className="button secondary" type="submit" name="decision" value="rejected">
          ارفض
        </button>
      </form>
    </details>
  );
}

function Subscription({ c, plans }: { c: AdminCompany; plans: Plan[] }) {
  return (
    <details className="withdraw">
      <summary>الاشتراك</summary>
      {c.plan_code ? null : (
        <form action={trialAction} className="form">
          <input type="hidden" name="id" value={c.id} />
          <PlanSelect id={`tp-${c.id}`} plans={plans} />
          <label className="choice">
            <input type="checkbox" name="founding" /> شريك مؤسس
          </label>
          <button className="button" type="submit">
            ابدأ الفترة التجريبية
          </button>
        </form>
      )}
      <form action={paymentAction} className="form">
        <input type="hidden" name="id" value={c.id} />
        <PlanSelect id={`pp-${c.id}`} plans={plans} />
        <label htmlFor={`am-${c.id}`}>المبلغ بالجنيه</label>
        <input id={`am-${c.id}`} name="amount" type="text" inputMode="decimal" dir="ltr" required />
        <label htmlFor={`rf-${c.id}`}>رقم العملية (فوري أو محفظة)</label>
        <input id={`rf-${c.id}`} name="ref" type="text" dir="ltr" required minLength={3} maxLength={100} />
        <label htmlFor={`dy-${c.id}`}>عدد الأيام</label>
        <input id={`dy-${c.id}`} name="days" type="text" inputMode="numeric" dir="ltr" defaultValue="30" required />
        <button className="button secondary" type="submit">
          سجّل الدفعة
        </button>
      </form>
    </details>
  );
}

export default async function AllCompanies({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const all = await loadForAdmin('/admin/companies/all', getAdminCompanies);
  const q = typeof sp.q === 'string' ? sp.q.trim().toLowerCase() : '';
  const show = typeof sp.show === 'string' && Object.hasOwn(VERIFICATION_LABELS, sp.show) ? sp.show : undefined;
  const companies =
    all?.filter(
      (c) =>
        (!show || c.verification === show) && (!q || `${c.name} ${c.owner_email ?? ''} ${c.owner_name ?? ''}`.toLowerCase().includes(q)),
    ) ?? null;
  const plans = companies ? await plansOrNone() : [];
  const documents = companies ? await documentsOf(companies) : new Map<string, CompanyDocument[]>();
  return (
    <main>
      <h1>كل الشركات</h1>
      <p className="crumb">
        <Link href="/admin/companies">شركة جديدة وطلبات الشركات</Link>
      </p>
      <Outcome sp={sp} done="اتسجّل." />
      <form action="/admin/companies/all" method="get" className="search" role="search">
        <label htmlFor="q">دوّر باسم الشركة أو صاحبها</label>
        <div className="search-row">
          <input id="q" name="q" type="search" defaultValue={q} maxLength={100} autoComplete="off" />
          {show ? <input type="hidden" name="show" value={show} /> : null}
          <button type="submit" className="button">
            بحث
          </button>
        </div>
      </form>
      <nav className="filters" aria-label="حالة التوثيق">
        <Link href="/admin/companies/all" aria-current={show ? undefined : 'page'}>
          الكل
        </Link>
        {['pending', 'verified', 'not_submitted'].map((s) => (
          <Link key={s} href={`/admin/companies/all?show=${s}`} aria-current={show === s ? 'page' : undefined}>
            {VERIFICATION_LABELS[s]}
          </Link>
        ))}
      </nav>
      {!companies ? (
        <p className="error" role="alert">
          مقدرناش نحمّل الشركات دلوقتي. جرّب تاني.
        </p>
      ) : companies.length === 0 ? (
        <p className="hint">{q || show ? 'مفيش شركات بالبحث ده.' : 'لسه مفيش شركات.'}</p>
      ) : (
        <ul className="plain">
          {companies.map((c) => (
            <li key={c.id} className="job" aria-label={c.name}>
              <h2>{c.name}</h2>
              {c.owner_email ? (
                <p>
                  {c.owner_name} — <span dir="ltr">{c.owner_email}</span>
                </p>
              ) : null}
              <p className="status">{VERIFICATION_LABELS[c.verification] ?? c.verification}</p>
              <p>
                {c.subscription_status
                  ? `الاشتراك: ${SUBSCRIPTION_LABELS[c.subscription_status] ?? c.subscription_status}${c.current_period_end ? ` لحد ${dateLabel(c.current_period_end)}` : ''}`
                  : 'مفيش اشتراك'}
              </p>
              {c.verification === 'pending' ? <Verification c={c} documents={documents.get(c.id) ?? []} /> : null}
              <Subscription c={c} plans={plans} />
              {c.owner_staff_id && c.owner_email ? <SetupLinkForm staffId={c.owner_staff_id} email={c.owner_email} /> : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
