import Link from 'next/link';
import { auditActionLabel, auditActorLabel } from '../../../lib/audit-labels';
import { getAuditLog, loadForPage } from '../../../lib/company';
import { dateTimeLabel } from '../../../lib/labels';
import { Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'سجل المراجعة — منصة التوظيف بالدليل' };

export default async function AuditLog({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const cursor = typeof sp.cursor === 'string' ? sp.cursor : undefined;
  const here = '/employer/audit-log';
  const token = await requireStaffToken(here);
  const { data: rows, forbidden } = await loadForPage(getAuditLog(token, cursor), here);
  return (
    <main>
      <h1>سجل المراجعة</h1>
      <p className="hint">كل فتح لبيانات مرشح وكل نقل وتعديل بيتسجل هنا باسم اللي عمله.</p>
      {!rows ? (
        <Unavailable here={here} forbidden={forbidden} what="السجل" />
      ) : rows.length === 0 ? (
        <section className="state" aria-live="polite">
          <p>{cursor ? 'مفيش سجلات أقدم.' : 'لسه مفيش سجلات.'}</p>
        </section>
      ) : (
        <>
          <ol aria-label="السجل">
            {rows.map((r) => (
              <li key={r.id}>
                {dateTimeLabel(r.at)} — {auditActorLabel(r)} — {auditActionLabel(r.action)}
                {r.reason ? ` — ${r.reason}` : ''}
              </li>
            ))}
          </ol>
          <Link className="button secondary" href={`${here}?cursor=${encodeURIComponent(rows[rows.length - 1]?.id ?? '')}`}>
            اعرض الأقدم
          </Link>
        </>
      )}
    </main>
  );
}
