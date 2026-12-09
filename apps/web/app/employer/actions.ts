'use server';

import { redirect } from 'next/navigation';
import { ApiError } from '../../lib/api';
import {
  bulkChangeStage,
  cancelInterview,
  changeApplicationStage,
  closeJob,
  markAttendance,
  proposeInterview,
  recordDecision,
  staffLogout,
  submitJobForReview,
  undoBulkStage,
  unlockContact,
} from '../../lib/company';
import { cairoLocalToIso } from '../../lib/labels';
import { clearStaffSession, readStaffRefreshToken, staffAccessTokenOrNull } from '../../lib/staff-session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOVES = new Set(['under_review', 'shortlisted', 'rejected']);

async function token(back: string): Promise<string> {
  const t = await staffAccessTokenOrNull();
  if (!t) redirect(`/employer/session/refresh?next=${encodeURIComponent(back)}`);
  return t;
}

/** The answer of an API call as a flag for the page: ok, or a short problem key the page turns into Arabic. */
function flag(r: { ok: true } | { ok: false; problem: { status: number; code: string } }, okFlag: string, back: string): string {
  if (r.ok) return `${okFlag}=1`;
  if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(back)}`);
  if (r.problem.status === 403) return 'problem=forbidden';
  if (r.problem.status === 404) return 'problem=not_found';
  if (r.problem.status === 409) return `problem=${r.problem.code === 'stage_change_not_allowed' ? 'move_not_allowed' : 'state'}`;
  if (r.problem.code === 'reason_required' || r.problem.code === 'invalid_reason') return 'problem=reason';
  return 'problem=failed';
}

export async function jobAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const op = String(form.get('op') ?? '');
  const back = `/employer/jobs/${id}`;
  if (!UUID.test(id) || (op !== 'submit' && op !== 'close')) redirect('/employer?problem=failed');
  const t = await token(back);
  let f: string;
  try {
    f = flag(op === 'submit' ? await submitJobForReview(id, t) : await closeJob(id, t), op === 'submit' ? 'submitted' : 'closed', back);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    f = 'problem=failed';
  }
  redirect(`${back}?${f}`);
}

export async function moveAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const to = String(form.get('to') ?? '');
  const back = `/employer/applications/${id}`;
  if (!UUID.test(id) || !MOVES.has(to)) redirect('/employer?problem=failed');
  const reason = String(form.get('reason_code') ?? '');
  const note = String(form.get('note') ?? '').trim();
  if (to === 'rejected' && !reason) redirect(`${back}?problem=reason`);
  if (note.length > 1000) redirect(`${back}?problem=note`);
  const t = await token(back);
  let f: string;
  try {
    const body = to === 'rejected' ? { to_status: to, reason_code: reason, ...(note ? { note } : {}) } : { to_status: to };
    f = flag(await changeApplicationStage(id, t, body), 'moved', back);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    f = 'problem=failed';
  }
  redirect(`${back}?${f}`);
}

export async function staffLogoutAction(): Promise<void> {
  const rt = await readStaffRefreshToken();
  if (rt) await staffLogout(rt).catch(() => undefined);
  await clearStaffSession();
  redirect('/employer/login');
}

export interface ContactState {
  phone?: string;
  email?: string | null;
  error?: string;
}

/** Opens the contact details (T6). The answer is shown on the same page; the API writes the audit row. */
export async function unlockContactAction(_prev: ContactState, form: FormData): Promise<ContactState> {
  const id = String(form.get('id') ?? '');
  const back = `/employer/applications/${id}`;
  if (!UUID.test(id)) return { error: PROBLEMS_TEXT.failed };
  const t = await token(back);
  try {
    const r = await unlockContact(id, t);
    if (r.ok) return { phone: r.data.phone_e164, email: r.data.email };
    if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(back)}`);
    if (r.problem.status === 403) return { error: PROBLEMS_TEXT.forbidden };
    if (r.problem.status === 409) return { error: 'بيانات التواصل بتتفتح بعد القايمة المختصرة بس.' };
    return { error: PROBLEMS_TEXT.failed };
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return { error: PROBLEMS_TEXT.failed };
  }
}
const PROBLEMS_TEXT = {
  failed: 'مقدرناش ننفّذ العملية. جرّب تاني.',
  forbidden: 'ينفع تشوف بس، النقل والتعديل مش من صلاحياتك.',
};

/** Moves the ticked applicants together. Each one is judged on its own; the page shows how many moved and offers an undo for 30 seconds. */
export async function bulkMoveAction(form: FormData): Promise<void> {
  const jobId = String(form.get('job_id') ?? '');
  const back = `/employer/jobs/${jobId}`;
  const to = String(form.get('to') ?? '');
  const ids = form.getAll('ids').map(String);
  if (!UUID.test(jobId) || !MOVES.has(to)) redirect('/employer?problem=failed');
  if (ids.length === 0 || ids.length > 100 || ids.some((i) => !UUID.test(i))) redirect(`${back}?problem=bulk_none`);
  const reason = String(form.get('reason_code') ?? '');
  const note = String(form.get('note') ?? '').trim();
  if (to === 'rejected' && !reason) redirect(`${back}?problem=reason`);
  if (note.length > 1000) redirect(`${back}?problem=note`);
  const t = await token(back);
  let f: string;
  try {
    const r = await bulkChangeStage(t, {
      application_ids: ids,
      to_status: to,
      ...(to === 'rejected' ? { reason_code: reason, ...(note ? { note } : {}) } : {}),
    });
    if (r.ok) {
      const refused = r.data.results.filter((x) => x.outcome === 'refused').length;
      f = `bulk_moved=${r.data.moved}&bulk_refused=${refused}&undo=${encodeURIComponent(r.data.undo_token)}`;
    } else f = flag(r, 'x', back);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    f = 'problem=failed';
  }
  redirect(`${back}?${f}`);
}

export async function undoBulkAction(form: FormData): Promise<void> {
  const jobId = String(form.get('job_id') ?? '');
  const undo = String(form.get('undo') ?? '');
  const back = `/employer/jobs/${jobId}`;
  if (!UUID.test(jobId) || !UUID.test(undo)) redirect('/employer?problem=failed');
  const t = await token(back);
  let f: string;
  try {
    const r = await undoBulkStage(undo, t);
    if (r.ok) f = `undone=${r.data.restored}`;
    else if (r.problem.status === 409) f = 'problem=undo_gone';
    else f = flag(r, 'x', back);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    f = 'problem=failed';
  }
  redirect(`${back}?${f}`);
}

const SLOTS = 3;
const HOUR = 3600_000;

export async function proposeInterviewAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const back = `/employer/applications/${id}`;
  if (!UUID.test(id)) redirect('/employer?problem=failed');
  const slots: { start: string; end: string }[] = [];
  for (let i = 1; i <= SLOTS; i++) {
    const a = String(form.get(`start_${i}`) ?? '').trim();
    const b = String(form.get(`end_${i}`) ?? '').trim();
    if (!a && !b) continue;
    const start = cairoLocalToIso(a);
    const end = cairoLocalToIso(b);
    if (
      !start ||
      !end ||
      Date.parse(end) <= Date.parse(start) ||
      Date.parse(end) - Date.parse(start) > 4 * HOUR ||
      Date.parse(start) <= Date.now()
    )
      redirect(`${back}?problem=slot_bad`);
    slots.push({ start, end });
  }
  const location = String(form.get('location') ?? '').trim();
  if (slots.length === 0 || !location || location.length > 300) redirect(`${back}?problem=slot_bad`);
  const t = await token(back);
  let f: string;
  try {
    const r = await proposeInterview(id, t, { slots, location });
    if (r.ok) f = r.data.sms === 'failed' ? 'problem=sms_failed' : 'interview=1';
    else if (r.problem.status === 409)
      f = `problem=${r.problem.code === 'interview_already_active' ? 'interview_active' : r.problem.code === 'interview_needs_shortlist' ? 'interview_shortlist' : 'state'}`;
    else f = flag(r, 'x', back);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    f = 'problem=failed';
  }
  redirect(`${back}?${f}`);
}

export async function interviewAction(form: FormData): Promise<void> {
  const app = String(form.get('app') ?? '');
  const id = String(form.get('id') ?? '');
  const op = String(form.get('op') ?? '');
  const back = `/employer/applications/${app}`;
  if (!UUID.test(app) || !UUID.test(id) || !['cancel', 'attended', 'no_show'].includes(op)) redirect('/employer?problem=failed');
  const t = await token(back);
  let f: string;
  try {
    const r = op === 'cancel' ? await cancelInterview(id, t) : await markAttendance(id, t, op === 'attended');
    if (r.ok) f = op === 'cancel' ? 'cancelled=1' : 'attendance=1';
    else if (r.problem.status === 409) f = 'problem=interview_closed';
    else if (r.problem.status === 422)
      f = `problem=${r.problem.code === 'interview_not_started' ? 'interview_not_started' : 'interview_not_confirmed'}`;
    else f = flag(r, 'x', back);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    f = 'problem=failed';
  }
  redirect(`${back}?${f}`);
}

export async function decisionAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const back = `/employer/applications/${id}`;
  const decision = String(form.get('decision') ?? '');
  if (!UUID.test(id) || !['hired', 'rejected', 'offer_declined'].includes(decision)) redirect('/employer?problem=failed');
  const reason = String(form.get('reason_code') ?? '');
  const start = String(form.get('start_date') ?? '').trim();
  const targets = String(form.get('targets_agreed') ?? '').trim();
  if (decision === 'rejected' && !reason) redirect(`${back}?problem=reason`);
  if (decision === 'hired' && !/^\d{4}-\d{2}-\d{2}$/.test(start)) redirect(`${back}?problem=start_date`);
  if (targets.length > 1000) redirect(`${back}?problem=note`);
  const t = await token(back);
  let f: string;
  try {
    const r = await recordDecision(id, t, {
      decision: decision as 'hired' | 'rejected' | 'offer_declined',
      ...(decision === 'rejected' ? { reason_code: reason } : {}),
      ...(decision === 'hired' ? { start_date: start, ...(targets ? { targets_agreed: targets } : {}) } : {}),
    });
    if (r.ok) f = 'decided=1';
    else if (r.problem.status === 409) f = 'problem=decision_taken';
    else if (r.problem.status === 422) f = 'problem=decision_not_allowed';
    else f = flag(r, 'x', back);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    f = 'problem=failed';
  }
  redirect(`${back}?${f}`);
}
