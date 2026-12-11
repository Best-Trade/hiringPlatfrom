import { call } from './candidate';

export interface PoolEntry {
  id: string;
  candidate_name: string;
  city: string | null;
  folder: string | null;
  rating: number | null;
  last_job: string | null;
  last_status: string | null;
  last_applied_at: string | null;
  added_at: string;
  needs_update: boolean;
}
export interface Pool {
  items: PoolEntry[];
  folders: { name: string; count: number }[];
}

const enc = encodeURIComponent;
export const getPool = (token: string, query: { q?: string; folder?: string }) => {
  const qs = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  return call<Pool>(`/v1/company/talent-pool${qs ? `?${qs}` : ''}`, { token });
};
export const addToPool = (applicationId: string, token: string) =>
  call<unknown>(`/v1/company/applications/${enc(applicationId)}/talent-pool`, { method: 'POST', token });
export const updatePoolEntry = (id: string, body: { folder?: string; rating?: number | null }, token: string) =>
  call<unknown>(`/v1/company/talent-pool/${enc(id)}`, { method: 'PATCH', token, body });
export const removeFromPool = (id: string, token: string) =>
  call<unknown>(`/v1/company/talent-pool/${enc(id)}`, { method: 'DELETE', token });
export const getPoolOffer = (applicationId: string, token: string) =>
  call<{ granted: boolean; text_version: string | null; body_ar: string | null }>(`/v1/me/applications/${enc(applicationId)}/talent-pool`, {
    token,
  });
export const joinPool = (applicationId: string, text_version: string, token: string) =>
  call<unknown>(`/v1/me/applications/${enc(applicationId)}/talent-pool`, { method: 'POST', token, body: { text_version } });
