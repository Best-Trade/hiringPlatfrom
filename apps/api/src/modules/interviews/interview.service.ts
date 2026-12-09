import type { Tx } from '../../db/session.js';
import { fail } from '../../http/errors/index.js';
import { StaffAccess } from '../../shared/staff-access.js';
import { InterviewRepository, type SmsTarget } from './interview.repository.js';
import { newLinkToken, type LinkToken } from './link-token.js';
import { presentAbsenceView, presentInterview, presentLinkView } from './presenter.js';
import type { AbsenceResponseInput, AttendanceInput, CancelInput, LinkActionInput, ProposeInput } from './schemas.js';

/** An SMS to send once the transaction has committed: the database only ever holds the token's hash. */
export interface PendingSms extends SmsTarget {
  kind: 'invitation' | 'cancelled' | 'absence';
  token?: LinkToken;
}

/**
 * Interviews by SMS link (docs/phase-3/BATCH-4-INTERVIEWS.md). The rules live in the database functions; this class picks the
 * caller's role, makes link tokens, and says which SMS must go out after commit.
 */
export class InterviewService {
  constructor(
    private readonly repo: InterviewRepository,
    private readonly staff: StaffAccess,
  ) {}

  static for(tx: Tx): InterviewService {
    return new InterviewService(new InterviewRepository(tx), new StaffAccess(tx));
  }

  async propose(applicationId: string, input: ProposeInput) {
    await this.staff.require('company_owner', 'recruiter');
    const token = newLinkToken();
    const row = await this.repo.propose(applicationId, input, token.hash);
    const sms: PendingSms = { kind: 'invitation', notification_id: row.notification_id, phone_e164: row.phone_e164, token };
    return { interview_id: row.interview_id, link_expires_at: new Date(row.link_expires_at).toISOString(), sms };
  }

  async list(applicationId: string) {
    await this.staff.require('company_owner', 'recruiter', 'dept_manager');
    if (!(await this.repo.applicationVisible(applicationId))) throw fail('application_not_found');
    return (await this.repo.listForApplication(applicationId)).map(presentInterview);
  }

  async cancel(interviewId: string, input: CancelInput) {
    await this.staff.require('company_owner', 'recruiter');
    const target = await this.repo.cancel(interviewId, input.reason?.trim() || null);
    return { sms: target ? ({ kind: 'cancelled', ...target } satisfies PendingSms) : null };
  }

  async markAttendance(interviewId: string, input: AttendanceInput) {
    await this.staff.require('company_owner', 'recruiter');
    const token = input.attended ? null : newLinkToken();
    const row = await this.repo.markAttendance(interviewId, input.attended, token?.hash ?? null);
    const sms: PendingSms | null =
      row && token ? { kind: 'absence', notification_id: row.notification_id, phone_e164: row.phone_e164, token } : null;
    return { response_due_at: row ? new Date(row.response_due_at).toISOString() : null, sms };
  }

  recordSms(notificationId: string, sent: boolean, provider: string | null): Promise<void> {
    return this.repo.recordSmsResult(notificationId, sent, provider);
  }

  // ----- the candidate's links: no login, the token is the only credential -----

  async linkView(tokenHash: string) {
    const v = await this.repo.interviewForLink(tokenHash);
    if (!v) throw fail('link_invalid');
    return presentLinkView(v);
  }

  async actOnLink(tokenHash: string, input: LinkActionInput) {
    const text =
      input.action === 'request_reschedule' ? (input.suggested_time ?? input.reason) : input.action === 'cancel' ? input.reason : undefined;
    await this.repo.actOnLink(tokenHash, input.action, input.slot_index ?? null, text?.trim() || null);
    return this.linkView(tokenHash);
  }

  async absenceView(tokenHash: string) {
    const v = await this.repo.absenceForLink(tokenHash);
    if (!v) throw fail('link_invalid');
    return presentAbsenceView(v);
  }

  async respondToAbsence(tokenHash: string, input: AbsenceResponseInput) {
    await this.repo.respondToAbsence(tokenHash, input.response, input.note?.trim() || null);
    return this.absenceView(tokenHash);
  }
}
