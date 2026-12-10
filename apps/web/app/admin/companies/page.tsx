import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCompanyLeads, type CompanyLead } from '../../../lib/admin';
import { requireAdminToken } from '../../../lib/admin-session';
import { ApiError } from '../../../lib/api';
import { dateLabel } from '../../../lib/labels';
import { CompanyForm } from './company-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'الشركات — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

const HERE = '/admin/companies';

export default async function AdminCompanies({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = await requireAdminToken(HERE);
  let leads: CompanyLead[] | null = null;
  try {
    const r = await getCompanyLeads(token);
    if (r.ok) leads = r.data;
    else if (r.problem.status === 401) redirect(`/admin/session/refresh?next=${encodeURIComponent(HERE)}`);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  const open = leads?.filter((l) => l.status === 'new' || l.status === 'contacted') ?? [];
  // Only the lead's id travels in the address; its name and email are read again here.
  const lead = open.find((l) => l.id === sp.lead);

  return (
    <main>
      <h1>شركة جديدة</h1>
      <CompanyForm
        key={lead?.id ?? 'new'}
        prefill={lead ? { lead_id: lead.id, name: lead.company_name, owner_name: lead.contact_name, owner_email: lead.email ?? '' } : {}}
      />
      <h2>طلبات الشركات</h2>
      {!leads ? (
        <p className="error" role="alert">
          مقدرناش نحمّل الطلبات دلوقتي. حدّث الصفحة وجرّب تاني.
        </p>
      ) : open.length === 0 ? (
        <p className="hint">مفيش طلبات مستنية.</p>
      ) : (
        <ul className="plain" aria-label="طلبات الشركات">
          {open.map((l) => (
            <li key={l.id} className="job">
              <h3>{l.company_name}</h3>
              <p>
                {l.contact_name} — <span dir="ltr">{l.phone}</span>
              </p>
              {l.email ? <p dir="ltr">{l.email}</p> : null}
              <p>{l.need}</p>
              <p className="hint">{dateLabel(l.created_at)}</p>
              <Link className="button secondary" href={`${HERE}?lead=${encodeURIComponent(l.id)}`}>
                املا النموذج من الطلب ده
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
