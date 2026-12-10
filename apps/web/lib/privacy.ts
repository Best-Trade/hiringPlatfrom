import { call } from './candidate';

export interface DataAccess {
  at: string;
  company_name: string;
  action: string;
}
export interface Appeal {
  id: string;
  kind: string;
  body: string;
  status: string;
  due_at: string;
  resolution_note: string | null;
  created_at: string;
}

export const getDataAccess = (token: string) => call<DataAccess[]>('/v1/me/data-access', { token });
export const exportMyData = (token: string) => call<unknown>('/v1/me/data-export', { method: 'POST', token });
export const requestDeletion = (token: string) => call<{ due_at: string }>('/v1/me/deletion-request', { method: 'POST', token });
export const getMyAppeals = (token: string) => call<Appeal[]>('/v1/me/appeals', { token });
export const createAppeal = (body: { kind: string; application_id: string; body: string }, token: string) =>
  call<Appeal>('/v1/me/appeals', { method: 'POST', token, body });
export const reportJob = (jobId: string, body: { reason_code: string; body?: string }, token: string) =>
  call<unknown>(`/v1/public/jobs/${encodeURIComponent(jobId)}/reports`, { method: 'POST', token, body });
export const sendCompanyLead = (body: { company_name: string; contact_name: string; phone: string; email?: string; need: string }) =>
  call<unknown>('/v1/public/company-leads', { method: 'POST', body });
