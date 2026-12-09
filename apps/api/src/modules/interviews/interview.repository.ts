import { BaseRepository } from '../../db/base-repository.js';
import type { ProposeInput } from './schemas.js';

export interface ProposedRow {
  interview_id: string;
  notification_id: string;
  phone_e164: string;
  link_expires_at: Date | string;
}

export interface SmsTarget {
  notification_id: string;
  phone_e164: string;
}

export interface AttendanceRow extends SmsTarget {
  response_due_at: Date | string;
}

export interface InterviewRow {
  id: string;
  status: string;
  location: string | null;
  slots: { start: string; end: string }[];
  scheduled: { start: string; end: string } | null;
  confirm_deadline: Date | string | null;
  link_expires_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
}

/** Every write goes through a database function (migrations 012 and 021); this class only calls them. */
export class InterviewRepository extends BaseRepository {
  propose(applicationId: string, input: ProposeInput, tokenHash: string): Promise<ProposedRow> {
    return this.one<ProposedRow>(
      `SELECT * FROM app.propose_interview(
         $1,
         ARRAY(SELECT tstzrange((s->>'start')::timestamptz, (s->>'end')::timestamptz)
                 FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(s, o) ORDER BY o),
         $3, $4, decode($5, 'hex'))`,
      [applicationId, JSON.stringify(input.slots), input.location, input.confirm_deadline ?? null, tokenHash],
      'application_not_found',
    );
  }

  cancel(interviewId: string, reason: string | null): Promise<SmsTarget | null> {
    return this.maybeOne<SmsTarget>('SELECT * FROM app.cancel_interview($1, $2)', [interviewId, reason]);
  }

  markAttendance(interviewId: string, attended: boolean, replyHash: string | null): Promise<AttendanceRow | null> {
    return this.maybeOne<AttendanceRow>(
      `SELECT * FROM app.mark_attendance($1, $2, CASE WHEN $3::text IS NULL THEN NULL ELSE decode($3, 'hex') END)`,
      [interviewId, attended, replyHash],
    );
  }

  recordSmsResult(notificationId: string, sent: boolean, provider: string | null): Promise<void> {
    return this.exec('SELECT app.record_sms_result($1, $2, $3)', [notificationId, sent, provider]);
  }

  /** Visible under RLS only to the application's company (and a department manager's assigned jobs). */
  async applicationVisible(applicationId: string): Promise<boolean> {
    return (await this.maybeOne("SELECT 1 FROM app.applications WHERE id = $1 AND status <> 'draft'", [applicationId])) !== null;
  }

  listForApplication(applicationId: string): Promise<InterviewRow[]> {
    return this.many<InterviewRow>(
      `SELECT i.id, i.status, i.location, i.confirm_deadline, i.link_expires_at, i.created_at, i.updated_at,
              (SELECT coalesce(jsonb_agg(jsonb_build_object('start', lower(x), 'end', upper(x)) ORDER BY o), '[]'::jsonb)
                 FROM unnest(i.proposed_slots) WITH ORDINALITY AS u(x, o)) AS slots,
              CASE WHEN i.scheduled_slot IS NULL THEN NULL
                   ELSE jsonb_build_object('start', lower(i.scheduled_slot), 'end', upper(i.scheduled_slot)) END AS scheduled
         FROM app.interviews i
        WHERE i.application_id = $1
        ORDER BY i.created_at DESC, i.id`,
      [applicationId],
    );
  }

  // ----- the candidate's links (no login) -----

  async interviewForLink(tokenHash: string): Promise<Record<string, unknown> | null> {
    return this.scalar<Record<string, unknown> | null>("SELECT app.interview_for_link(decode($1, 'hex')) AS v", [tokenHash]);
  }

  actOnLink(tokenHash: string, action: string, slotIndex: number | null, text: string | null): Promise<void> {
    return this.exec("SELECT app.interview_link_act(decode($1, 'hex'), $2, $3, $4)", [tokenHash, action, slotIndex, text]);
  }

  async absenceForLink(tokenHash: string): Promise<Record<string, unknown> | null> {
    return this.scalar<Record<string, unknown> | null>("SELECT app.absence_for_link(decode($1, 'hex')) AS v", [tokenHash]);
  }

  respondToAbsence(tokenHash: string, response: string, note: string | null): Promise<void> {
    return this.exec("SELECT app.respond_to_absence(decode($1, 'hex'), $2, $3)", [tokenHash, response, note]);
  }
}
