import { call } from './candidate';

export interface Program {
  id: string;
  slug: string;
  title: string;
  category: string;
  starts_on: string;
  weeks: number;
  max_companies: number;
  max_interns: number;
  shared_session: string | null;
}
export interface Internship {
  id: string;
  title: string;
  status: 'draft' | 'published' | 'closed' | 'cancelled';
  starts_on: string;
  weeks: number;
  seats: number;
  stipend_monthly: number;
  learning_plan?: Outcome[];
}
export interface PublicInternship {
  id: string;
  program_slug: string | null;
  program_title: string | null;
  title: string;
  company_name: string;
  workplace: string;
  city: string | null;
  hours_per_week: number;
  starts_on: string;
  weeks: number;
  stipend_monthly: number;
  stipend_total: number;
  seats_left: number;
}
export type Outcome = { week_from: number; week_to: number; title: string; deliverable: string };

export const listInternships = (token: string) => call<Internship[]>('/v1/employer/internships', { token });
export const listMentors = (token: string) => call<{ id: string; full_name: string }[]>('/v1/employer/mentors', { token });
export const listOpenPrograms = (token: string) => call<Program[]>('/v1/employer/internship-programs', { token });
export const createInternship = (body: Record<string, unknown>, token: string) =>
  call<{ id: string }>('/v1/employer/internships', { method: 'POST', token, body });
export const savePlan = (id: string, body: Outcome[], token: string) =>
  call<unknown>(`/v1/employer/internships/${encodeURIComponent(id)}/learning-plan`, { method: 'PUT', token, body });
export const publishInternship = (id: string, token: string) =>
  call<unknown>(`/v1/employer/internships/${encodeURIComponent(id)}/publish`, { method: 'POST', token, body: { commitment: true } });

export const getPublicInternships = () => call<PublicInternship[]>('/v1/public/internships');
export const getPublicPrograms = () => call<Program[]>('/v1/public/internship-programs');
export const createProgram = (body: Record<string, unknown>, token: string) =>
  call<unknown>('/v1/admin/internship-programs', { method: 'POST', token, body });

export const INTERNSHIP_STATUS: Record<Internship['status'], string> = {
  draft: 'مسودة',
  published: 'منشور',
  closed: 'مقفول',
  cancelled: 'ملغي',
};
export const PAY_METHODS: Record<string, string> = {
  instapay: 'InstaPay',
  bank_transfer: 'تحويل بنكي',
  wallet: 'محفظة موبايل',
  cash: 'كاش',
};

export interface InternApplication {
  id: string;
  internship_id: string;
  status: 'submitted' | 'shortlisted' | 'accepted' | 'rejected' | 'withdrawn';
  motivation: string | null;
  entry_task_answer: string | null;
  created_at: string;
}
export interface Placement {
  id: string;
  internship_id: string;
  title?: string | null;
  status: 'pending_terms' | 'active' | 'completed' | 'ended_early';
  starts_on: string;
  ends_on: string;
  stipend_monthly: number;
  stipends: { id: string; period_no: number; amount: number; due_on: string; status: string }[];
  mentor_reviews: { id: string; week_no: number; due_on: string; rating: string | null; note: string | null }[];
  deliverables: { id: string; title: string; link: string; accepted: boolean | null; mentor_feedback: string | null }[];
}

const enc = encodeURIComponent;
export const applyToInternship = (body: { internship_id: string; motivation?: string; entry_task_answer?: string }, token: string) =>
  call<unknown>('/v1/me/internship-applications', { method: 'POST', token, body });
export const myInternApplications = (token: string) => call<InternApplication[]>('/v1/me/internship-applications', { token });
export const myPlacements = (token: string) => call<Placement[]>('/v1/me/placements', { token });
export const acceptTerms = (id: string, token: string) =>
  call<unknown>(`/v1/me/placements/${enc(id)}/accept-terms`, { method: 'POST', token });
export const confirmStipend = (id: string, received: boolean, token: string) =>
  call<unknown>(`/v1/me/stipends/${enc(id)}/confirm`, { method: 'POST', token, body: { received } });
export const submitWork = (id: string, body: { title: string; link: string }, token: string) =>
  call<unknown>(`/v1/me/placements/${enc(id)}/deliverables`, { method: 'POST', token, body });

export const internApplications = (id: string, token: string) =>
  call<InternApplication[]>(`/v1/employer/internships/${enc(id)}/applications`, { token });
export const decideIntern = (id: string, body: { decision: string; reason_code?: string }, token: string) =>
  call<unknown>(`/v1/employer/internship-applications/${enc(id)}/decision`, { method: 'POST', token, body });
export const companyPlacements = (token: string) => call<Placement[]>('/v1/employer/placements', { token });
export const markStipendPaid = (id: string, token: string) =>
  call<unknown>(`/v1/employer/stipends/${enc(id)}/mark-paid`, { method: 'POST', token });
export const mentorReview = (id: string, body: { rating: string; note: string }, token: string) =>
  call<unknown>(`/v1/employer/mentor-reviews/${enc(id)}`, { method: 'PUT', token, body });
export const reviewWork = (id: string, body: { accepted: boolean; feedback: string; portfolio_allowed: boolean }, token: string) =>
  call<unknown>(`/v1/employer/deliverables/${enc(id)}/review`, { method: 'POST', token, body });
export const completeInternship = (id: string, body: { outcome: string; recommendation?: string }, token: string) =>
  call<unknown>(`/v1/employer/placements/${enc(id)}/complete`, { method: 'POST', token, body });

export const APPLICATION_STATUS: Record<InternApplication['status'], string> = {
  submitted: 'اتبعت',
  shortlisted: 'في القايمة المختصرة',
  accepted: 'اتقبل',
  rejected: 'ما اتقبلش',
  withdrawn: 'اتسحب',
};
export const PLACEMENT_STATUS: Record<Placement['status'], string> = {
  pending_terms: 'مستني الموافقة على الشروط',
  active: 'شغال',
  completed: 'خلص',
  ended_early: 'انتهى بدري',
};
export const STIPEND_STATUS: Record<string, string> = {
  due: 'مستحقة',
  marked_paid: 'الشركة دفعتها',
  confirmed: 'وصلت',
  disputed: 'عليها بلاغ',
  resolved: 'اتحلت',
};
export const END_OUTCOMES: Record<string, string> = {
  job_offer: 'هنعرض عليه شغل',
  recommendation: 'خلص ومعاه توصية',
  completed_no_offer: 'خلص من غير عرض',
  ended_early: 'انتهى بدري',
};
