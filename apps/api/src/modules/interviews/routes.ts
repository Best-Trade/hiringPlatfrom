import type { Claims } from '../../auth/jwt.js';
import { withSession } from '../../db/session.js';
import { idParam, readBody, requireActor, type ModuleDeps } from '../../http/route-kit.js';
import type { Router } from '../../types.js';
import { InterviewService, type PendingSms } from './interview.service.js';
import { absenceLink, hashFromPath, interviewLink } from './link-token.js';
import { absenceReplySms, interviewCancelledSms, interviewInvitationSms } from './messages.js';
import { AbsenceResponseInput, AttendanceInput, CancelInput, LinkActionInput, ProposeInput } from './schemas.js';

export type SmsOutcome = 'sent' | 'failed';

/**
 * Sends an SMS after the transaction that asked for it has committed, then records the result on its notification. A failure
 * never undoes the interview: the company sees `sms: failed` and can cancel and propose again. Neither the phone nor the text is logged.
 */
async function deliver({ db, log, sms, webBaseUrl }: ModuleDeps, claims: Claims, p: PendingSms): Promise<SmsOutcome> {
  const url =
    p.kind === 'invitation'
      ? interviewLink(webBaseUrl, p.token!.token)
      : p.kind === 'absence'
        ? absenceLink(webBaseUrl, p.token!.token)
        : undefined;
  const body =
    p.kind === 'invitation' ? interviewInvitationSms(url!) : p.kind === 'absence' ? absenceReplySms(url!) : interviewCancelledSms();
  let sent = true;
  try {
    await sms.sendText(p.phone_e164, body, { kind: p.kind, url });
  } catch (e) {
    sent = false;
    log.warn('sms_failed', { kind: p.kind, error: e instanceof Error ? e.message.slice(0, 60) : 'unknown' });
  }
  await withSession(db, claims, (tx) => InterviewService.for(tx).recordSms(p.notification_id, sent, null));
  return sent ? 'sent' : 'failed';
}

/** The company's side: propose, list, cancel, attendance (owner and recruiter; a department manager may only read). */
export function registerCompanyInterviewRoutes(app: Router, deps: ModuleDeps): void {
  const { db } = deps;

  app.post('/company/applications/:id/interviews', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const input = await readBody(c, ProposeInput);
    const r = await withSession(db, claims, (tx) => InterviewService.for(tx).propose(id, input));
    const sms = await deliver(deps, claims, r.sms);
    return c.json({ interview_id: r.interview_id, status: 'proposed', link_expires_at: r.link_expires_at, sms }, 201);
  });

  app.get('/company/applications/:id/interviews', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    return c.json(await withSession(db, claims, (tx) => InterviewService.for(tx).list(id)));
  });

  app.post('/company/interviews/:id/cancel', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const input = await readBody(c, CancelInput);
    const r = await withSession(db, claims, (tx) => InterviewService.for(tx).cancel(id, input));
    const sms = r.sms ? await deliver(deps, claims, r.sms) : 'not_needed';
    return c.json({ interview_id: id, status: 'cancelled_by_company', sms });
  });

  app.post('/company/interviews/:id/attendance', async (c) => {
    const claims = requireActor(c, 'staff');
    const id = idParam(c);
    const input = await readBody(c, AttendanceInput);
    const r = await withSession(db, claims, (tx) => InterviewService.for(tx).markAttendance(id, input));
    const sms = r.sms ? await deliver(deps, claims, r.sms) : 'not_needed';
    return c.json({ interview_id: id, status: input.attended ? 'attended' : 'no_show', response_due_at: r.response_due_at, sms });
  });
}

/** The candidate's SMS links. Public (PUBLIC_ROUTES): the token in the path is the only credential, and any bad token is 410. */
export function registerInterviewLinkRoutes(app: Router, { db }: ModuleDeps): void {
  app.get('/links/interviews/:token', async (c) => {
    const hash = hashFromPath(c.req.param('token'));
    return c.json(await withSession(db, null, (tx) => InterviewService.for(tx).linkView(hash)));
  });

  app.post('/links/interviews/:token/actions', async (c) => {
    const hash = hashFromPath(c.req.param('token'));
    const input = await readBody(c, LinkActionInput);
    return c.json(await withSession(db, null, (tx) => InterviewService.for(tx).actOnLink(hash, input)));
  });

  app.get('/links/absences/:token', async (c) => {
    const hash = hashFromPath(c.req.param('token'));
    return c.json(await withSession(db, null, (tx) => InterviewService.for(tx).absenceView(hash)));
  });

  app.post('/links/absences/:token/response', async (c) => {
    const hash = hashFromPath(c.req.param('token'));
    const input = await readBody(c, AbsenceResponseInput);
    return c.json(await withSession(db, null, (tx) => InterviewService.for(tx).respondToAbsence(hash, input)));
  });
}
