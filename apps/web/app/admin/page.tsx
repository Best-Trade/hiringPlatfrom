import Link from 'next/link';
import {
  getAdminAudit,
  getAdminCompanies,
  getAppeals,
  getCompanyLeads,
  getDeletions,
  getJobRuns,
  getReports,
  getReviewQueue,
} from '../../lib/admin';
import { loadForAdmin } from '../../lib/admin-page';
import { auditActionLabel } from '../../lib/audit-labels';
import { dateTimeLabel, numberLabel } from '../../lib/labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'نظرة عامة — وظفني', robots: { index: false, follow: false } };

const HERE = '/admin';

/** A number to act on. null: its list could not be loaded, which is not the same as zero. */
function Card({ href, label, count, urgent }: { href: string; label: string; count: number | null; urgent?: boolean }) {
  return (
    <li>
      <Link href={href} className={urgent && count ? 'stat urgent' : 'stat'}>
        <span className="stat-number">{count === null ? '—' : numberLabel(count)}</span>
        <span className="stat-label">{label}</span>
      </Link>
    </li>
  );
}

export default async function AdminHome() {
  const [jobs, reports, appeals, deletions, leads, companies, runs, audit] = await Promise.all([
    loadForAdmin(HERE, getReviewQueue),
    loadForAdmin(HERE, getReports),
    loadForAdmin(HERE, getAppeals),
    loadForAdmin(HERE, getDeletions),
    loadForAdmin(HERE, getCompanyLeads),
    loadForAdmin(HERE, getAdminCompanies),
    loadForAdmin(HERE, getJobRuns),
    loadForAdmin(HERE, (t) => getAdminAudit(t)),
  ]);
  const waiting = companies?.filter((c) => c.verification === 'pending').slice(0, 5) ?? [];
  const count = <T,>(list: T[] | null, keep: (x: T) => boolean = () => true) => (list ? list.filter(keep).length : null);

  return (
    <main>
      <h1>نظرة عامة</h1>

      <h2>مستني قرارك</h2>
      <ul className="stats" aria-label="مستني قرارك">
        <Card href="/admin/jobs" label="وظايف للمراجعة" count={count(jobs)} />
        <Card
          href="/admin/companies/all?show=pending"
          label="شركات مستنية توثيق"
          count={count(companies, (c) => c.verification === 'pending')}
        />
        <Card
          href="/admin/companies"
          label="طلبات شركات جديدة"
          count={count(leads, (l) => l.status === 'new' || l.status === 'contacted')}
        />
        <Card href="/admin/reports" label="بلاغات مفتوحة" count={count(reports, (r) => r.status !== 'decided')} urgent />
        <Card
          href="/admin/appeals"
          label="اعتراضات مفتوحة"
          count={count(appeals, (a) => a.status === 'submitted' || a.status === 'in_review')}
        />
        <Card
          href="/admin/deletions"
          label="طلبات مسح بيانات"
          count={count(deletions, (d) => d.status === 'open' || d.status === 'in_progress')}
        />
      </ul>

      {waiting.length > 0 ? (
        <section className="panel" aria-labelledby="to-verify">
          <h2 id="to-verify">محتاجة تحقق قبل التفعيل</h2>
          <ul className="rows">
            {waiting.map((c) => (
              <li key={c.id} className="row-head">
                <div>
                  <h3>{c.name}</h3>
                  <p className="hint">{c.owner_name}</p>
                </div>
                <Link className="button secondary" href="/admin/companies/all?show=pending">
                  راجع
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {audit?.length ? (
        <section className="panel" aria-labelledby="last">
          <h2 id="last">آخر العمليات</h2>
          <ul className="rows table">
            {audit.slice(0, 5).map((r) => (
              <li key={r.id}>
                <strong>{r.actor_kind === 'admin' ? r.actor_name : 'النظام'}</strong>
                <span>{auditActionLabel(r.action)}</span>
                <span className="hint">{dateTimeLabel(r.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <h2>المنصة</h2>
      <ul className="stats" aria-label="المنصة">
        <Card href="/admin/companies/all" label="الشركات" count={count(companies)} />
        <Card
          href="/admin/companies/all?show=verified"
          label="شركات موثّقة"
          count={count(companies, (c) => c.verification === 'verified')}
        />
        <Card href="/admin/runs" label="مهام فشلت (آخر 50)" count={count(runs, (r) => r.ok === false)} urgent />
      </ul>
    </main>
  );
}
