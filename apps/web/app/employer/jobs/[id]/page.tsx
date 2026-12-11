import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../lib/api';
import { getCompanyJob, listJobApplications, listRejectionReasons, unwrapForCompanyPage, type ApplicantRow } from '../../../../lib/company';
import { EMPLOYER_PROBLEMS } from '../../../../lib/employer-problems';
import { appStatusLabel, dateLabel, employmentLabel, jobReturnReasonLabel, jobStatusLabel, workplaceLabel } from '../../../../lib/labels';
import { requireStaffToken } from '../../../../lib/staff-session';
import { bulkMoveAction, jobAction, undoBulkAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'وظيفة — وظفني' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RETURN_REASON = 'الأدمن رجّع الوظيفة للشركة';

export default async function EmployerJob({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const cursor = typeof sp.cursor === 'string' ? sp.cursor : undefined;
  const here = `/employer/jobs/${id}`;
  const token = await requireStaffToken(here);
  const job = unwrapForCompanyPage(await getCompanyJob(id, token).catch(rethrow), here);

  let rows: { items: ApplicantRow[]; next_cursor: string | null } | null = null;
  try {
    rows = unwrapForCompanyPage(await listJobApplications(id, token, { cursor }), here);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  const reasonsResult = await listRejectionReasons(token).catch(() => null);
  const reasons = reasonsResult?.ok ? reasonsResult.data : [];
  const undo = typeof sp.undo === 'string' ? sp.undo : undefined;
  const problem = typeof sp.problem === 'string' ? EMPLOYER_PROBLEMS[sp.problem] : undefined;

  return (
    <main className="wide">
      <p className="crumb">
        <Link href="/employer">← كل الوظايف</Link>
      </p>
      <h1>{job.title}</h1>
      <p className="status">{jobStatusLabel(job.status)}</p>
      <p className="facts">
        {job.city} · {employmentLabel(job.employment_type)} · {workplaceLabel(job.workplace)}
      </p>
      {sp.created ? (
        <p className="notice" role="status">
          حفظنا الوظيفة كمسودة.
        </p>
      ) : null}
      {sp.saved ? (
        <p className="notice" role="status">
          حفظنا التعديل.
        </p>
      ) : null}
      {sp.bulk_moved !== undefined ? (
        <section className="notice" role="status">
          <p>
            اتنقل {String(sp.bulk_moved)} طلب
            {Number(sp.bulk_refused) > 0 ? ` ومقدرناش ننقل ${String(sp.bulk_refused)} (حالتهم مش بتسمح)` : ''}.
          </p>
          {undo ? (
            <form action={undoBulkAction}>
              <input type="hidden" name="job_id" value={job.id} />
              <input type="hidden" name="undo" value={undo} />
              <button className="button secondary" type="submit">
                تراجع (متاح 30 ثانية)
              </button>
            </form>
          ) : null}
        </section>
      ) : null}
      {sp.undone !== undefined ? (
        <p className="notice" role="status">
          رجّعنا {String(sp.undone)} طلب لحالته.
        </p>
      ) : null}
      {sp.submitted ? (
        <p className="notice" role="status">
          بعتنا الوظيفة للمراجعة.
        </p>
      ) : null}
      {sp.closed ? (
        <p className="notice" role="status">
          قفلنا الوظيفة والطلبات المفتوحة اتردّ عليها.
        </p>
      ) : null}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
      {job.review?.decision === 'return_to_company' ? (
        <section className="notice" aria-label={RETURN_REASON}>
          <p>
            {RETURN_REASON}
            {job.review.reason_code ? `: ${jobReturnReasonLabel(job.review.reason_code)}` : ''}.
          </p>
          {job.review.note ? <p>{job.review.note}</p> : null}
        </section>
      ) : null}

      {['draft', 'pending_review', 'published', 'paused'].includes(job.status) ? (
        <p>
          <Link className="button secondary" href={`/employer/jobs/${job.id}/edit`}>
            تعديل الوظيفة
          </Link>
        </p>
      ) : null}
      {job.status === 'draft' ? (
        <form action={jobAction}>
          <input type="hidden" name="id" value={job.id} />
          <input type="hidden" name="op" value="submit" />
          <button className="button" type="submit">
            ابعت للمراجعة
          </button>
        </form>
      ) : null}
      {job.status === 'published' || job.status === 'paused' ? (
        <details className="withdraw">
          <summary>قفل الوظيفة</summary>
          <p>كل الطلبات المفتوحة هتتردّ عليها إن الوظيفة اتقفلت. متأكد؟</p>
          <form action={jobAction}>
            <input type="hidden" name="id" value={job.id} />
            <input type="hidden" name="op" value="close" />
            <button className="button secondary" type="submit">
              أيوه، اقفل الوظيفة
            </button>
          </form>
        </details>
      ) : null}

      <p>
        <Link className="button secondary" href={`${here}/shortlist`}>
          القايمة المختصرة
        </Link>
      </p>
      <h2>المتقدمين</h2>
      {!rows ? (
        <section className="state" role="alert">
          <p>مقدرناش نحمّل المتقدمين دلوقتي. جرّب تاني.</p>
          <Link className="button" href={here}>
            حاول تاني
          </Link>
        </section>
      ) : rows.items.length === 0 && !cursor ? (
        <section className="state" aria-live="polite">
          <p>لسه محدش قدّم على الوظيفة دي.</p>
        </section>
      ) : (
        <>
          <p className="hint">الدرجات لسه مش محسوبة، فالترتيب بالأحدث.</p>
          <form action={bulkMoveAction} className="form split-form">
            <input type="hidden" name="job_id" value={job.id} />
            <ul className="jobs" aria-label="المتقدمين">
              {rows.items.map((a) => (
                <li key={a.application_id} className="job applicant">
                  <span className="avatar" aria-hidden="true">
                    {a.candidate_display_name.trim().charAt(0)}
                  </span>
                  <label className="check">
                    <input type="checkbox" name="ids" value={a.application_id} />
                    <span>علّم {a.candidate_display_name}</span>
                  </label>
                  <h3>
                    <Link href={`/employer/applications/${a.application_id}`}>{a.candidate_display_name}</Link>
                  </h3>
                  <p className="status">{appStatusLabel(a.status)}</p>
                  <p className="facts">
                    {a.city ?? 'مدينة غير محددة'} · إجابات الأسئلة: {a.answered} · قدّم {dateLabel(a.applied_at)}
                  </p>
                </li>
              ))}
            </ul>
            <fieldset>
              <legend>نقل المعلَّمين</legend>
              <label htmlFor="bulk_to">انقلهم لـ</label>
              <select id="bulk_to" name="to" defaultValue="under_review">
                <option value="under_review">المراجعة</option>
                <option value="shortlisted">القايمة المختصرة</option>
                <option value="rejected">استبعاد</option>
              </select>
              <label htmlFor="bulk_reason">سبب الاستبعاد (للاستبعاد بس)</label>
              <select id="bulk_reason" name="reason_code" defaultValue="">
                <option value="">اختار السبب</option>
                {reasons.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label_ar}
                  </option>
                ))}
              </select>
              <label htmlFor="bulk_note">ملاحظة (اختياري)</label>
              <textarea id="bulk_note" name="note" maxLength={1000} rows={2} />
              <button className="button" type="submit">
                انقل المعلَّمين
              </button>
            </fieldset>
          </form>
          {rows.next_cursor ? (
            <Link className="button secondary" href={`${here}?cursor=${encodeURIComponent(rows.next_cursor)}`}>
              اعرض أكتر
            </Link>
          ) : null}
        </>
      )}
    </main>
  );
}

function rethrow(e: unknown): never {
  throw e;
}
