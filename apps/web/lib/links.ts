import { call } from './candidate';

// The two SMS-link pages (interview and absence reply). No sign-in: the token in the address is the only credential, so it is
// checked for its shape before any call and is never written to a log or a cookie.

export { isLinkToken } from './link-token';

export interface TimeRange {
  start: string;
  end: string;
}

export interface InterviewLinkView {
  job_title: string;
  company_name: string;
  location: string;
  status: string;
  slots: TimeRange[];
  scheduled: TimeRange | null;
  confirm_deadline: string | null;
  can_apologize: boolean;
}

export type InterviewAction =
  | { action: 'choose_slot'; slot_index: number }
  | { action: 'request_reschedule'; suggested_time?: string }
  | { action: 'cancel'; reason?: string };

export const getInterviewLink = (token: string) => call<InterviewLinkView>(`/v1/links/interviews/${token}`);
export const actOnInterviewLink = (token: string, body: InterviewAction) =>
  call<InterviewLinkView>(`/v1/links/interviews/${token}/actions`, { method: 'POST', body });

export interface AbsenceLinkView {
  job_title: string;
  company_name: string;
  interview_start: string | null;
  response_due_at: string | null;
  answered: boolean;
  open: boolean;
}

export const ABSENCE_RESPONSES = ['attended', 'company_changed', 'emergency', 'other'] as const;
export type AbsenceResponse = (typeof ABSENCE_RESPONSES)[number];

export const getAbsenceLink = (token: string) => call<AbsenceLinkView>(`/v1/links/absences/${token}`);
export const respondToAbsence = (token: string, body: { response: AbsenceResponse; note?: string }) =>
  call<AbsenceLinkView>(`/v1/links/absences/${token}/response`, { method: 'POST', body });
