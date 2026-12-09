import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../lib/api';
import { getApplyForm, getPublicJob, unwrapForPage, type ApplyForm } from '../../../../lib/candidate';
import { dateLabel, numberLabel } from '../../../../lib/labels';
import { requireAccessToken } from '../../../../lib/session';
import { ApplyFormView } from './apply-form';

export const dynamic = 'force-dynamic';

export default async function Apply({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const here = `/jobs/${encodeURIComponent(slug)}/apply`;
  const token = await requireAccessToken(here);

  let title = '';
  let form: ApplyForm | null = null;
  let gone = false;
  let failed = false;
  try {
    const job = await getPublicJob(slug);
    if (!job.ok) {
      if (job.problem.status === 404) notFound();
      if (job.problem.status === 410) gone = true;
      else failed = true;
    } else {
      title = job.data.title;
      const f = await getApplyForm(job.data.id, token);
      if (f.ok) form = f.data;
      else if (f.problem.status === 410) gone = true;
      else if (f.problem.status === 404) notFound();
      else form = unwrapForPage(f, here);
    }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    failed = true;
    console.error(JSON.stringify({ event: 'apply_form_failed', reason: e.message, status: e.status }));
  }

  if (gone || failed || !form) {
    return (
      <main>
        <h1>التقديم</h1>
        <section className="state" role={failed ? 'alert' : undefined} aria-live="polite">
          <p>{gone ? 'الوظيفة دي مش متاحة للتقديم دلوقتي.' : 'مقدرناش نحمّل صفحة التقديم دلوقتي. جرّب تاني.'}</p>
          <Link className="button" href={gone ? '/jobs' : here}>
            {gone ? 'شوف وظايف تانية' : 'حاول تاني'}
          </Link>
        </section>
      </main>
    );
  }

  if (form.already_applied) {
    return (
      <main>
        <h1>{title}</h1>
        <section className="state" aria-live="polite">
          <p>إنت قدّمت على الوظيفة دي قبل كده.</p>
          <Link className="button" href="/me/applications">
            طلباتي
          </Link>
        </section>
      </main>
    );
  }

  if (form.quota.used >= form.quota.weekly_limit) {
    const resets = dateLabel(form.quota.resets_at);
    return (
      <main>
        <h1>{title}</h1>
        <section className="state" aria-live="polite">
          <p>
            خلّصت حصتك الأسبوعية ({numberLabel(form.quota.weekly_limit)} طلبات).{resets ? ` بتتجدد ${resets}.` : ''} تقدر تسحب طلب مفتوح، بس
            السحب مابيرجّعش الحصة.
          </p>
          <Link className="button secondary" href="/me/applications">
            طلباتي
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main>
      <p className="crumb">
        <Link href={`/jobs/${encodeURIComponent(slug)}`}>← الوظيفة</Link>
      </p>
      <h1>التقديم على: {title}</h1>
      <ApplyFormView slug={slug} form={form} idempotencyKey={crypto.randomUUID()} />
    </main>
  );
}
