import { notFound, redirect } from 'next/navigation';
import { ApiError } from './api';
import { call, type Result, type TokenPair } from './candidate';

// The company-facing calls, typed from specs/openapi/openapi.yaml (employer tag).

export const staffLogin = (email: string, password: string) =>
  call<TokenPair>('/v1/auth/staff/login', { method: 'POST', body: { email, password } });
export const staffSetPassword = (token: string, password: string) =>
  call<unknown>('/v1/auth/staff/password-setup', { method: 'POST', body: { token, password } });
export const staffRefresh = (refresh_token: string) => call<TokenPair>('/v1/auth/refresh', { method: 'POST', body: { refresh_token } });
export const staffLogout = (refresh_token: string) => call<unknown>('/v1/auth/logout', { method: 'POST', body: { refresh_token } });

/** A company page: 401 renews the session, 404 is the not-found page (another company's id looks the same), the rest is an error. */
export function unwrapForCompanyPage<T>(r: Result<T>, next: string): T {
  if (r.ok) return r.data;
  if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(next)}`);
  if (r.problem.status === 404) notFound();
  throw new ApiError(r.problem.code, r.problem.status);
}

export type JobStatus = 'draft' | 'pending_review' | 'published' | 'paused' | 'hidden' | 'closed' | 'expired';
export interface JobBody {
  category: string;
  job_title_id: string | null;
  title: string;
  description: string;
  city: string;
  area: string | null;
  employment_type: string;
  workplace: string;
  schedule: { work_days: number[]; start_time?: string; end_time?: string; shift: string; weekly_hours: number };
  salary: { min: number; max: number; basis: string; structure: string; show_in_ad: boolean };
  confidential: boolean;
  track: 'standard' | 'pilot';
  shortlist_size: number;
  requirements: { kind: 'must' | 'nice'; text: string; is_uncertain: boolean }[];
  screening_questions?: { qtype: 'yes_no' | 'choice' | 'text'; prompt: string; options?: string[]; required: boolean }[];
}
export interface CompanyJob {
  id: string;
  slug: string;
  status: JobStatus;
  title: string;
  description?: string;
  category: string;
  job_title_id?: string | null;
  city: string;
  area?: string | null;
  employment_type: string;
  workplace: string;
  schedule?: { work_days: number[]; start_time?: string; end_time?: string; shift?: string; weekly_hours?: number };
  salary?: { min: number; max: number; basis: string; structure?: string; show_in_ad?: boolean } | null;
  confidential?: boolean;
  track?: 'standard' | 'pilot';
  shortlist_size?: number;
  requirements?: { kind: 'must' | 'nice'; text: string; weight?: number; is_uncertain?: boolean }[];
  screening_questions?: { qtype: 'yes_no' | 'choice' | 'text'; prompt: string; options?: string[]; required?: boolean }[];
  counts?: Record<string, number>;
  review?: { decision: 'publish' | 'return_to_company'; reason_code: string | null; note: string | null; decided_at: string } | null;
}
export const listCompanyJobs = (token: string, status?: string) =>
  call<CompanyJob[]>(`/v1/company/jobs${status ? `?status=${encodeURIComponent(status)}` : ''}`, { token });
export const getCompanyJob = (id: string, token: string) => call<CompanyJob>(`/v1/company/jobs/${encodeURIComponent(id)}`, { token });
export const createJob = (body: JobBody, token: string) => call<CompanyJob>('/v1/company/jobs', { method: 'POST', token, body });
export const updateJob = (id: string, body: JobBody, token: string) =>
  call<CompanyJob>(`/v1/company/jobs/${encodeURIComponent(id)}`, { method: 'PATCH', token, body });
export const submitJobForReview = (id: string, token: string) =>
  call<unknown>(`/v1/company/jobs/${encodeURIComponent(id)}/submit-for-review`, { method: 'POST', token });
export const closeJob = (id: string, token: string) =>
  call<unknown>(`/v1/company/jobs/${encodeURIComponent(id)}/close`, { method: 'POST', token });

export type ApplicationStatus =
  | 'draft'
  | 'submitted'
  | 'voice_requested'
  | 'under_review'
  | 'shortlisted'
  | 'interview_scheduled'
  | 'offer'
  | 'hired'
  | 'offer_declined'
  | 'rejected'
  | 'withdrawn'
  | 'job_closed';
export interface ApplicantRow {
  application_id: string;
  candidate_display_name: string;
  city: string | null;
  method: 'cv' | 'voice' | 'manual';
  status: ApplicationStatus;
  scores_status: 'pending' | 'ready';
  answered: string;
  has_voice_interview: boolean;
  applied_at: string;
}
export const listJobApplications = (id: string, token: string, opts: { status?: string; cursor?: string } = {}) => {
  const q = new URLSearchParams();
  if (opts.status) q.set('status', opts.status);
  if (opts.cursor) q.set('cursor', opts.cursor);
  const qs = q.toString();
  return call<{ items: ApplicantRow[]; next_cursor: string | null }>(
    `/v1/company/jobs/${encodeURIComponent(id)}/applications${qs ? `?${qs}` : ''}`,
    { token },
  );
};

export interface ApplicationDetail extends ApplicantRow {
  checks: {
    requirement: string;
    kind: 'must' | 'nice';
    result: 'met' | 'not_met' | 'unverified' | 'partial';
    evidence_text?: string | null;
  }[];
  facts: { id: string; fact_type: string; value: Record<string, unknown> }[];
  answers: { question_id: string; prompt: string; qtype: string; answer: unknown }[];
  history: {
    from_status: ApplicationStatus | null;
    to_status: ApplicationStatus;
    changed_by_kind: 'staff' | 'candidate' | 'system';
    reason_code?: string | null;
    note?: string | null;
    changed_at: string;
  }[];
  contact_unlocked: boolean;
  first_viewed_at: string | null;
}
export const getApplicationForCompany = (id: string, token: string) =>
  call<ApplicationDetail>(`/v1/company/applications/${encodeURIComponent(id)}`, { token });
export const changeApplicationStage = (id: string, token: string, body: { to_status: string; reason_code?: string; note?: string }) =>
  call<{ application_id: string; status: ApplicationStatus }>(`/v1/company/applications/${encodeURIComponent(id)}/stage`, {
    method: 'POST',
    token,
    body,
  });
export const listRejectionReasons = (token: string) =>
  call<{ code: string; label_ar: string }[]>('/v1/company/rejection-reasons', { token });

// The moves the API allows from each status (B8). The API stays the judge; this only decides which buttons to offer.
export const MOVES: Partial<Record<ApplicationStatus, ('under_review' | 'shortlisted' | 'rejected')[]>> = {
  submitted: ['under_review', 'shortlisted', 'rejected'],
  voice_requested: ['under_review', 'shortlisted', 'rejected'],
  under_review: ['shortlisted', 'rejected'],
  shortlisted: ['under_review', 'rejected'],
  interview_scheduled: ['rejected'],
};

export interface ShortlistEntry extends ApplicantRow {
  checks: ApplicationDetail['checks'];
  plus?: string | null;
  minus?: string | null;
}
export const getShortlist = (id: string, token: string) =>
  call<ShortlistEntry[]>(`/v1/company/jobs/${encodeURIComponent(id)}/shortlist`, { token });
export const unlockContact = (id: string, token: string) =>
  call<{ phone_e164: string; email: string | null }>(`/v1/company/applications/${encodeURIComponent(id)}/contact`, {
    method: 'POST',
    token,
  });

export interface BulkResult {
  undo_token: string;
  to_status: string;
  moved: number;
  undo_expires_at: string;
  results: { application_id: string; outcome: 'moved' | 'unchanged' | 'refused'; reason: string | null }[];
}
export const bulkChangeStage = (
  token: string,
  body: { application_ids: string[]; to_status: string; reason_code?: string; note?: string },
) => call<BulkResult>('/v1/company/applications/bulk-stage', { method: 'POST', token, body });
export const undoBulkStage = (undoToken: string, token: string) =>
  call<{ undo_token: string; restored: number; results: { application_id: string; outcome: 'restored' | 'skipped' }[] }>(
    `/v1/company/applications/bulk-stage/${encodeURIComponent(undoToken)}/undo`,
    { method: 'POST', token },
  );

export type InterviewStatus =
  'proposed' | 'confirmed' | 'reschedule_requested' | 'cancelled_by_candidate' | 'cancelled_by_company' | 'attended' | 'no_show';
export interface CompanyInterview {
  id: string;
  status: InterviewStatus;
  location: string | null;
  slots: { start: string; end: string }[];
  scheduled: { start: string; end: string } | null;
  confirm_deadline: string | null;
  link_expires_at: string;
}
export const listApplicationInterviews = (id: string, token: string) =>
  call<CompanyInterview[]>(`/v1/company/applications/${encodeURIComponent(id)}/interviews`, { token });
export const proposeInterview = (
  id: string,
  token: string,
  body: { slots: { start: string; end: string }[]; location: string; confirm_deadline?: string },
) =>
  call<{ interview_id: string; status: 'proposed'; link_expires_at: string; sms: 'sent' | 'failed' }>(
    `/v1/company/applications/${encodeURIComponent(id)}/interviews`,
    { method: 'POST', token, body },
  );
export const cancelInterview = (id: string, token: string, reason?: string) =>
  call<{ interview_id: string; status: string; sms: 'sent' | 'failed' | 'not_needed' }>(
    `/v1/company/interviews/${encodeURIComponent(id)}/cancel`,
    { method: 'POST', token, body: reason ? { reason } : {} },
  );
export const markAttendance = (id: string, token: string, attended: boolean) =>
  call<{ interview_id: string; status: string; response_due_at: string | null; sms: string }>(
    `/v1/company/interviews/${encodeURIComponent(id)}/attendance`,
    { method: 'POST', token, body: { attended } },
  );
export const recordDecision = (
  id: string,
  token: string,
  body: { decision: 'hired' | 'rejected' | 'offer_declined'; reason_code?: string; start_date?: string; targets_agreed?: string },
) =>
  call<{ decision_id: string; application_id: string; status: string; outcome_check_due: string | null }>(
    `/v1/company/applications/${encodeURIComponent(id)}/decision`,
    { method: 'POST', token, body },
  );

// ---- dashboard, subscription, verification, hidden jobs, appeals, audit log
export interface Dashboard {
  time_to_qualified_shortlist_days: number | null;
  baseline_time_to_shortlist_days: number | null;
  hr_hours_saved: number | null;
  interview_attendance_pct: number | null;
  retention_90d: { retained: number; total: number } | null;
  action_items: { kind: string; count: number; link: string }[];
  jobs?: { id: string; title: string; status: string; applications: number; new_applications: number; shortlisted: number }[];
}
export const getDashboard = (token: string) => call<Dashboard>('/v1/company/dashboard', { token });

export interface Subscription {
  plan: {
    code: string;
    name_ar: string;
    max_open_jobs?: number;
    max_team_members?: number;
    monthly_applicants_limit?: number;
    monthly_sms_limit?: number;
  };
  status: 'trial' | 'active' | 'grace' | 'lapsed' | 'deleted';
  founding_partner: boolean;
  current_period_end: string;
  cancelled_at: string | null;
  payment_method: 'card_auto' | 'manual' | null;
}
export const getSubscription = (token: string) => call<Subscription>('/v1/employer/subscription', { token });
export const cancelSubscription = (token: string) => call<unknown>('/v1/employer/subscription/cancel', { method: 'POST', token });

export interface VerificationState {
  verification: 'not_submitted' | 'pending' | 'verified' | 'needs_correction' | 'rejected';
  expires_at: string | null;
  documents: { doc_type: string; status: string; reason_code: string | null; note: string | null; uploaded_at: string }[];
}
export const getVerification = (token: string) => call<VerificationState>('/v1/employer/verification', { token });
export const uploadDocument = (form: FormData, token: string) =>
  call<{ id: string }>('/v1/employer/verification/documents', { method: 'POST', token, form });
export const requestVerification = (token: string) => call<unknown>('/v1/employer/verification', { method: 'POST', token });

export interface HideEvent {
  id: string;
  job_id: string;
  reason_code: string;
  report_count: number;
  created_at: string;
  response_due_at: string;
  company_response: string | null;
  responded_at: string | null;
  decision: 'restored' | 'kept_hidden' | null;
  decided_at: string | null;
}
export const listHideEvents = (token: string) => call<HideEvent[]>('/v1/employer/job-hide-events', { token });
export const respondToHide = (id: string, response: string, token: string) =>
  call<unknown>(`/v1/employer/job-hide-events/${encodeURIComponent(id)}/response`, { method: 'POST', token, body: { response } });

export interface Appeal {
  id: string;
  kind: string;
  status: 'submitted' | 'in_review' | 'accepted' | 'rejected';
  body: string;
  due_at: string;
  overdue?: boolean;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
}
export const listAppeals = (token: string) => call<Appeal[]>('/v1/company/appeals', { token });
export const resolveAppeal = (id: string, body: { decision: 'accepted' | 'rejected'; resolution_note: string }, token: string) =>
  call<Appeal>(`/v1/company/appeals/${encodeURIComponent(id)}/resolve`, { method: 'POST', token, body });

export interface AuditEntry {
  id: string;
  at: string;
  actor_kind: string;
  actor_name: string;
  action: string;
  entity_type: string;
  reason: string | null;
}
export const getAuditLog = (token: string, cursor?: string) =>
  call<AuditEntry[]>(`/v1/company/audit-log${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { token });

// ---- team and hire results
export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: 'company_owner' | 'recruiter' | 'dept_manager';
  status: 'invited' | 'active' | 'disabled';
}
export const listTeam = (token: string) => call<TeamMember[]>('/v1/company/team', { token });
export const inviteTeamMember = (body: { email: string; role: 'recruiter' | 'dept_manager'; job_ids?: string[] }, token: string) =>
  call<{ id: string; setup_link: string }>('/v1/company/team', { method: 'POST', token, body });

export const newTeamPasswordLink = (id: string, token: string) =>
  call<{ setup_link: string }>(`/v1/company/team/${encodeURIComponent(id)}/setup-link`, { method: 'POST', token });

export type HireResultCode = 'pending' | 'not_retained' | 'retained_successful' | 'retained_not_successful' | 'not_measurable';
export interface HireResults {
  items: { decision_id: string; due_at: string; result: HireResultCode }[];
  counts: Record<string, number>;
}
export const listHireResults = (token: string) => call<HireResults>('/v1/company/hire-results', { token });
export interface HireOutcomeBody {
  still_employed: boolean;
  passed_probation?: 'yes' | 'no' | 'no_probation';
  met_targets?: 'yes' | 'partially' | 'no' | 'no_targets';
  left_by?: 'employee' | 'company';
  leave_reason?: 'better_offer' | 'schedule_location' | 'performance' | 'personal' | 'unknown' | 'other';
  note?: string;
}
export const submitHireOutcome = (id: string, body: HireOutcomeBody, token: string) =>
  call<unknown>(`/v1/company/hire-outcomes/${encodeURIComponent(id)}`, { method: 'PUT', token, body });

/** A page of its own: the data, or "not for this role" (403), or null when the API could not be reached (the page shows its error state). */
export async function loadForPage<T>(
  p: Promise<Result<T>>,
  next: string,
  opts: { missingIsNotReady?: boolean } = {},
): Promise<{ data: T | null; forbidden: boolean; notReady?: boolean }> {
  try {
    const r = await p;
    if (r.ok) return { data: r.data, forbidden: false };
    if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(next)}`);
    if (r.problem.status === 403) return { data: null, forbidden: true };
    if (r.problem.status === 404) {
      if (opts.missingIsNotReady) return { data: null, forbidden: false, notReady: true };
      notFound();
    }
    return { data: null, forbidden: false };
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return { data: null, forbidden: false };
  }
}
