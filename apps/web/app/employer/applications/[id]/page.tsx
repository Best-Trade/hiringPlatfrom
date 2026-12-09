import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getApplicationForCompany, listRejectionReasons, MOVES, unwrapForCompanyPage } from '../../../../lib/company';
import { EMPLOYER_PROBLEMS } from '../../../../lib/employer-problems';
import { appStatusLabel, checkLabel, dateLabel, moveLabel } from '../../../../lib/labels';
import { requireStaffToken } from '../../../../lib/staff-session';
import { ContactBox } from '../../contact-box';
import { moveAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'طلب تقديم — منصة التوظيف بالدليل' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WHO = { staff: 'الشركة', candidate: 'المتقدم', system: 'النظام' } as const;

export default async function EmployerApplication({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const here = `/employer/applications/${id}`;
  const token = await requireStaffToken(here);
  const a = unwrapForCompanyPage(await getApplicationForCompany(id, token), here);
  const moves = MOVES[a.status] ?? [];
  const reasonsResult = await listRejectionReasons(token).catch(() => null);
  const reasons = reasonsResult?.ok ? reasonsResult.data : [];
  const reasonLabel = (code: string | null | undefined) => reasons.find((r) => r.code === code)?.label_ar ?? code ?? null;
  const problem = typeof sp.problem === 'string' ? EMPLOYER_PROBLEMS[sp.problem] : undefined;

  return (
    <main>
      <p className="crumb">
        <Link href="/employer">← كل الوظايف</Link>
      </p>
      <h1>{a.candidate_display_name}</h1>
      <p className="status">{appStatusLabel(a.status)}</p>
      <p className="facts">
        {a.city ?? 'مدينة غير محددة'} · قدّم {dateLabel(a.applied_at)}
        {a.contact_unlocked ? ' · بيانات التواصل مفتوحة' : ''}
      </p>
      {sp.moved ? (
        <p className="notice" role="status">
          اتنقل الطلب.
        </p>
      ) : null}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}

      {moves.length ? (
        <section aria-label="نقل الطلب">
          <h2>نقل الطلب</h2>
          {moves
            .filter((m) => m !== 'rejected')
            .map((m) => (
              <form key={m} action={moveAction}>
                <input type="hidden" name="id" value={a.application_id} />
                <input type="hidden" name="to" value={m} />
                <button className="button" type="submit">
                  {moveLabel(m)}
                </button>
              </form>
            ))}
          {moves.includes('rejected') ? (
            <details className="withdraw">
              <summary>استبعاد</summary>
              <form action={moveAction} className="form">
                <input type="hidden" name="id" value={a.application_id} />
                <input type="hidden" name="to" value="rejected" />
                <label htmlFor="reason_code">سبب الاستبعاد</label>
                <select id="reason_code" name="reason_code" required defaultValue="">
                  <option value="" disabled>
                    اختار السبب
                  </option>
                  {reasons.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label_ar}
                    </option>
                  ))}
                </select>
                <label htmlFor="note">ملاحظة (اختياري)</label>
                <textarea id="note" name="note" maxLength={1000} rows={3} />
                <p className="hint">المتقدم بيشوف إنه اتستبعد، مش السبب ولا الملاحظة.</p>
                <button className="button secondary" type="submit">
                  أكّد الاستبعاد
                </button>
              </form>
            </details>
          ) : null}
        </section>
      ) : null}

      {['shortlisted', 'interview_scheduled', 'offer', 'hired'].includes(a.status) ? (
        <ContactBox id={a.application_id} unlocked={a.contact_unlocked} />
      ) : null}

      <section aria-label="الشروط">
        <h2>الشروط</h2>
        <p className="hint">الدرجات لسه مش محسوبة. ده اللي المتقدم قاله عن نفسه.</p>
        {a.checks?.length ? (
          <ul className="jobs">
            {a.checks.map((c) => (
              <li key={c.requirement} className="job">
                <p>
                  {c.requirement} ({c.kind === 'must' ? 'أساسي' : 'مفضّل'})
                </p>
                <p className="status">{checkLabel(c.result)}</p>
                {c.evidence_text ? <p className="facts">{c.evidence_text}</p> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p>مفيش شروط.</p>
        )}
      </section>

      <section aria-label="الإجابات">
        <h2>الإجابات</h2>
        {a.answers?.length ? (
          <dl>
            {a.answers.map((x) => (
              <div key={x.question_id}>
                <dt>{x.prompt}</dt>
                <dd>{typeof x.answer === 'boolean' ? (x.answer ? 'أيوه' : 'لأ') : String(x.answer ?? '')}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p>مفيش إجابات.</p>
        )}
      </section>

      <section aria-label="السجل">
        <h2>السجل</h2>
        <ol>
          {(a.history ?? []).map((h) => (
            <li key={`${h.changed_at}-${h.to_status}`}>
              {appStatusLabel(h.to_status)} — {WHO[h.changed_by_kind]} — {dateLabel(h.changed_at)}
              {h.reason_code ? ` — ${reasonLabel(h.reason_code)}` : ''}
              {h.note ? ` — ${h.note}` : ''}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
