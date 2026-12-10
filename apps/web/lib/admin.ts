import type { AuditEntry } from './company';
import { call } from './candidate';
import type { Tokens } from './session';

export const adminLogin = (email: string, password: string, totp: string) =>
  call<Tokens>('/v1/auth/staff/login', { method: 'POST', body: { email, password, totp } });

export interface ReviewItem {
  id: string;
  title: string;
  description: string;
  city: string;
  employment_type: string;
  workplace: string;
  company_name: string;
  company_verification: string;
  submitted_at: string;
  times_returned: number;
  schedule: { work_days: number[] | null; start_time: string | null; end_time: string | null; weekly_hours: number | null };
  salary: { min: number | null; max: number | null; basis: string | null; show_in_ad: boolean };
  requirements: { kind: 'must' | 'nice'; text: string }[];
  flags: string[];
}

export const getReviewQueue = (token: string) => call<ReviewItem[]>('/v1/admin/jobs/review-queue', { token });
export const reviewJob = (
  id: string,
  body: { decision: 'publish' | 'return_to_company'; reason_code?: string; note?: string },
  token: string,
) => call<unknown>(`/v1/admin/jobs/${encodeURIComponent(id)}/review`, { method: 'POST', token, body });

export interface CompanyLead {
  id: string;
  company_name: string;
  contact_name: string;
  phone: string;
  email: string | null;
  need: string;
  status: 'new' | 'contacted' | 'converted' | 'rejected';
  created_at: string;
}

export const getCompanyLeads = (token: string) => call<CompanyLead[]>('/v1/admin/company-leads', { token });

export interface CompanyInput {
  name: string;
  industry?: string;
  owner_name: string;
  owner_email: string;
  lead_id?: string;
}

export const createCompany = (body: CompanyInput, token: string) =>
  call<{ company_id: string; owner_staff_id: string; setup_link: string; setup_link_expires_at: string }>('/v1/admin/companies', {
    method: 'POST',
    token,
    body,
  });

export interface AdminReport {
  id: string;
  target_kind: string;
  reason_code: string;
  status: 'open' | 'decided';
  priority: number;
  company_id: string | null;
  job_id: string | null;
  body: string | null;
  created_at: string;
  overdue: boolean;
}
export interface AdminAppeal {
  id: string;
  kind: string;
  body: string;
  status: string;
  due_at: string;
  overdue: boolean;
}
export interface DeletionRequest {
  id: string;
  candidate_id: string;
  status: string;
  due_at: string;
  overdue: boolean;
}

export const getReports = (token: string) => call<AdminReport[]>('/v1/admin/reports', { token });
export const decideReport = (id: string, body: { decision: 'upheld' | 'dismissed'; resolution: string }, token: string) =>
  call<unknown>(`/v1/admin/reports/${encodeURIComponent(id)}/decision`, { method: 'POST', token, body });
export const getAppeals = (token: string) => call<AdminAppeal[]>('/v1/admin/appeals', { token });
export const resolveAppeal = (id: string, body: { decision: 'accepted' | 'rejected'; resolution_note: string }, token: string) =>
  call<unknown>(`/v1/admin/appeals/${encodeURIComponent(id)}/resolve`, { method: 'POST', token, body });
export const getDeletions = (token: string) => call<DeletionRequest[]>('/v1/admin/deletion-requests', { token });
export const executeDeletion = (id: string, token: string) =>
  call<unknown>(`/v1/admin/deletion-requests/${encodeURIComponent(id)}/execute`, { method: 'POST', token });

export interface JobRun {
  id: string;
  task: string;
  started_at: string;
  ok: boolean | null;
  error: string | null;
}
export const getSettings = (token: string) => call<Record<string, unknown>>('/v1/admin/settings', { token });
export const saveSetting = (key: string, value: unknown, token: string) =>
  call<unknown>('/v1/admin/settings', { method: 'PATCH', token, body: { [key]: value } });
export const getAdminAudit = (token: string, cursor?: string) =>
  call<AuditEntry[]>(`/v1/admin/audit-log${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { token });
export const getJobRuns = (token: string) => call<JobRun[]>('/v1/admin/job-runs?limit=50', { token });

export interface AdminCompany {
  id: string;
  name: string;
  status: string;
  verification: string;
  owner_staff_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  plan_code: string | null;
  subscription_status: string | null;
  current_period_end: string | null;
}
export interface Plan {
  code: string;
  name_ar: string;
  price_egp: number;
}

const companyPath = (id: string, rest: string) => `/v1/admin/companies/${encodeURIComponent(id)}/${rest}`;
export const getAdminCompanies = (token: string) => call<AdminCompany[]>('/v1/admin/companies', { token });
export const getPlans = () => call<Plan[]>('/v1/plans');
export const startTrial = (id: string, body: { plan: string; founding_partner: boolean }, token: string) =>
  call<unknown>(companyPath(id, 'subscription/trial'), { method: 'POST', token, body });
export const recordPayment = (id: string, body: { plan: string; amount_egp: number; provider_ref: string; days: number }, token: string) =>
  call<unknown>(companyPath(id, 'subscription/payments'), { method: 'POST', token, body });
export const recordVerificationCall = (id: string, body: { result: string; phone_called: string }, token: string) =>
  call<unknown>(companyPath(id, 'verification-calls'), { method: 'POST', token, body });
export const decideVerification = (id: string, body: { decision: string; reason_code?: string; note?: string }, token: string) =>
  call<unknown>(companyPath(id, 'verification-decision'), { method: 'POST', token, body });
export const newSetupLink = (staffId: string, token: string) =>
  call<{ setup_link: string; setup_link_expires_at: string }>(`/v1/admin/staff/${encodeURIComponent(staffId)}/setup-link`, {
    method: 'POST',
    token,
  });

export interface CompanyDocument {
  id: string;
  doc_type: string;
  status: string;
  created_at: string;
}
export const listCompanyDocuments = (id: string, token: string) => call<CompanyDocument[]>(companyPath(id, 'documents'), { token });
