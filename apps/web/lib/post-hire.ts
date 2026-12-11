import { call } from './candidate';

export interface OfferInput {
  title: string;
  start_date: string;
  salary_amount: number;
  salary_basis: 'net' | 'gross';
  commission_text?: string;
  schedule_text: string;
  probation_months: number;
  benefits_text?: string;
  targets_text?: string;
}
export interface Offer extends OfferInput {
  id: string;
  status: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired' | 'withdrawn';
  expires_at: string | null;
}
export interface OfferForCandidate extends OfferInput {
  company_name: string;
  expires_at: string;
  status: Offer['status'];
  notice_ar: string;
}
export interface Employee {
  id: string;
  full_name: string;
  job_title: string;
  source: 'platform' | 'external';
  status: 'onboarding' | 'probation' | 'confirmed' | 'ended' | 'left';
  start_date: string;
  probation_day: number | null;
  onboarding_progress: { done: number; total: number };
  next_action: string | null;
  next_action_due: string | null;
}

const enc = encodeURIComponent;
export const listOffers = (applicationId: string, token: string) =>
  call<Offer[]>(`/v1/employer/applications/${enc(applicationId)}/offers`, { token });
export const createOffer = (applicationId: string, body: OfferInput, token: string) =>
  call<Offer>(`/v1/employer/applications/${enc(applicationId)}/offers`, { method: 'POST', token, body });
export const updateOffer = (id: string, body: OfferInput, token: string) =>
  call<Offer>(`/v1/employer/offers/${enc(id)}`, { method: 'PATCH', token, body });
export const sendOffer = (id: string, expiry_days: number, token: string) =>
  call<Offer & { sms: 'sent' | 'failed' }>(`/v1/employer/offers/${enc(id)}/send`, { method: 'POST', token, body: { expiry_days } });
export const withdrawOffer = (id: string, token: string) =>
  call<unknown>(`/v1/employer/offers/${enc(id)}/withdraw`, { method: 'POST', token });

export const getOfferByLink = (linkToken: string) => call<OfferForCandidate>(`/v1/links/offers/${enc(linkToken)}`);
export const respondToOffer = (linkToken: string, body: { accept: boolean; decline_reason?: string }) =>
  call<{ result: 'accepted' | 'declined' | 'expired' }>(`/v1/links/offers/${enc(linkToken)}/respond`, { method: 'POST', body });

export const listEmployees = (token: string) =>
  call<{ items: Employee[]; counts: Record<string, number> }>('/v1/employer/employees', { token });
export const addEmployee = (body: { full_name: string; job_title: string; start_date: string; probation_months: number }, token: string) =>
  call<Employee>('/v1/employer/employees', { method: 'POST', token, body });

export const EMPLOYEE_STATUS: Record<Employee['status'], string> = {
  onboarding: 'استلام',
  probation: 'فترة تجربة',
  confirmed: 'اتثبّت',
  ended: 'انتهى',
  left: 'مشي',
};
export const BASIS: Record<string, string> = { net: 'صافي', gross: 'إجمالي' };
export const DECLINE_REASONS: Record<string, string> = {
  salary: 'المرتب',
  schedule_location: 'المواعيد أو المكان',
  other_offer: 'عندي عرض تاني',
  personal: 'ظروف شخصية',
};
