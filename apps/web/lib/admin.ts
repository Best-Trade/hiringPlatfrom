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
