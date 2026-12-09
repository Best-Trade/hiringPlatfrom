'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../../../lib/api';
import { createApplication, getApplyForm, grantProcessingConsent, type ApplyBody } from '../../../../lib/candidate';
import { ACCESS_COOKIE } from '../../../../lib/session';
import { cookies } from 'next/headers';

export interface ApplyState {
  error?: string;
  /** Ids of the questions or requirements to look at again (the API's problem_ids, or what is missing here). */
  fieldIds?: string[];
}

const KEY = /^[A-Za-z0-9_-]{8,100}$/;
const NETWORK = 'مقدرناش نوصّل للخدمة دلوقتي. اضغط «ابعت» تاني وهيتبعت مرة واحدة بس.';

export async function submitApplication(_prev: ApplyState, form: FormData): Promise<ApplyState> {
  const slug = String(form.get('slug') ?? '');
  const jobId = String(form.get('job_id') ?? '');
  const key = String(form.get('idempotency_key') ?? '');
  const textVersion = String(form.get('text_version') ?? '');
  const policyVersion = String(form.get('policy_version') ?? '');
  const back = `/jobs/${encodeURIComponent(slug)}/apply`;
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) redirect(`/session/refresh?next=${encodeURIComponent(back)}`);
  if (!KEY.test(key) || !jobId) return { error: 'الصفحة قديمة. حدّثها وحاول تاني.' };
  if (form.get('consent') !== 'on') return { error: 'لازم توافق على معالجة بياناتك عشان تقدّم.', fieldIds: ['consent'] };
  if (!textVersion || !policyVersion) return { error: 'الصفحة قديمة. حدّثها وحاول تاني.' };

  let outcome: 'created' | { error: string; fieldIds?: string[] };
  try {
    // What the job asks for is read again here, so the answers are built from the questions as they are now, not from the page.
    const f = await getApplyForm(jobId, token);
    if (!f.ok) {
      if (f.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(back)}`);
      return { error: f.problem.message_ar };
    }
    const answers: ApplyBody['answers'] = [];
    const missing: string[] = [];
    for (const q of f.data.questions) {
      const raw = String(form.get(`q_${q.id}`) ?? '').trim();
      if (!raw) {
        if (q.required) missing.push(q.id);
        continue;
      }
      if (q.qtype === 'yes_no') answers.push({ question_id: q.id, answer: raw === 'yes' });
      else answers.push({ question_id: q.id, answer: raw });
    }
    const requirement_answers: ApplyBody['requirement_answers'] = [];
    for (const r of f.data.confirm_requirements) {
      const raw = String(form.get(`r_${r.id}`) ?? '');
      if (raw !== 'yes' && raw !== 'no') missing.push(r.id);
      else requirement_answers.push({ requirement_id: r.id, answer: raw === 'yes' });
    }
    if (missing.length) return { error: 'في أسئلة لسه ما جاوبتش عليها.', fieldIds: missing };

    // The consent is the candidate's tick on this form, for the version they saw. Granting it again while one is active is harmless.
    const g = await grantProcessingConsent(textVersion, token);
    if (!g.ok) return { error: g.problem.message_ar };
    const r = await createApplication(
      {
        job_id: jobId,
        idempotency_key: key,
        consent: { text_version: textVersion, policy_version: policyVersion },
        answers,
        requirement_answers,
      },
      token,
    );
    if (r.ok) outcome = 'created';
    else if (r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(back)}`);
    else outcome = { error: r.problem.message_ar, fieldIds: r.problem.problem_ids.length ? r.problem.problem_ids : undefined };
  } catch (e) {
    if (e instanceof ApiError) return { error: NETWORK };
    throw e;
  }
  if (outcome === 'created') redirect('/me/applications?applied=1');
  return outcome;
}
