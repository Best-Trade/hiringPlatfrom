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

export interface OnboardingItem {
  id: string;
  kind: 'document' | 'task';
  title: string;
  assignee: 'employee' | 'company' | 'manager';
  sensitive: boolean;
  status: 'pending' | 'uploaded' | 'accepted' | 'rejected' | 'done';
  reject_note: string | null;
}
export type TemplateItem = Pick<OnboardingItem, 'kind' | 'title' | 'assignee' | 'sensitive'>;
export interface Probation {
  probation_months: number;
  probation_end_date: string | null;
  reviews: { id: string; day_no: number; due_on: string; rating: string | null; note: string | null }[];
  decision: { outcome: 'confirm' | 'end'; targets_met: string; note: string | null; decided_at: string } | null;
}

export const getEmployee = (id: string, token: string) =>
  call<Employee & { targets_text: string | null }>(`/v1/employer/employees/${enc(id)}`, { token });
export const listOnboarding = (id: string, token: string) =>
  call<OnboardingItem[]>(`/v1/employer/employees/${enc(id)}/onboarding`, { token });
export const addOnboardingTask = (id: string, body: { title: string; assignee: 'company' | 'manager' }, token: string) =>
  call<unknown>(`/v1/employer/employees/${enc(id)}/onboarding`, { method: 'POST', token, body: { kind: 'task', ...body } });
export const addOnboardingDocument = (id: string, body: { title: string; sensitive: boolean }, token: string) =>
  call<unknown>(`/v1/employer/employees/${enc(id)}/onboarding`, {
    method: 'POST',
    token,
    body: { kind: 'document', assignee: 'employee', ...body },
  });
export const setOnboardingItem = (itemId: string, body: { status: string; reject_note?: string }, token: string) =>
  call<unknown>(`/v1/employer/onboarding-items/${enc(itemId)}`, { method: 'PATCH', token, body });
export const getTemplate = (token: string) => call<TemplateItem[]>('/v1/employer/onboarding-template', { token });
export const saveTemplate = (body: TemplateItem[], token: string) =>
  call<unknown>('/v1/employer/onboarding-template', { method: 'PUT', token, body });
export const getProbation = (id: string, token: string) => call<Probation>(`/v1/employer/employees/${enc(id)}/probation`, { token });
export const submitReview = (reviewId: string, body: { rating: string; note?: string }, token: string) =>
  call<unknown>(`/v1/employer/probation-reviews/${enc(reviewId)}`, { method: 'PUT', token, body });
export const decideProbation = (
  id: string,
  body: { outcome: string; end_reason?: string; targets_met: string; note?: string },
  token: string,
) => call<unknown>(`/v1/employer/employees/${enc(id)}/probation-decision`, { method: 'POST', token, body });

export const RATINGS: Record<string, string> = { on_track: 'ماشي كويس', partial: 'جزئيًا', off_track: 'مش ماشي' };
export const END_REASONS: Record<string, string> = {
  performance: 'الأداء',
  attendance: 'الحضور',
  team_fit: 'الانسجام مع الفريق',
  employee_left: 'الموظف مشي',
  other: 'سبب تاني',
};
export const TARGETS_MET: Record<string, string> = { yes: 'أيوه', partially: 'جزئيًا', no: 'لأ', no_targets: 'مفيش أهداف متحددة' };
export const ITEM_STATUS: Record<OnboardingItem['status'], string> = {
  pending: 'مطلوب',
  uploaded: 'محتاج مراجعة',
  accepted: 'اتقبل',
  rejected: 'مرفوض',
  done: 'خلص',
};
