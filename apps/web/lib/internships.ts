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
