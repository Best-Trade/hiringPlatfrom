import { call } from './candidate';

export interface Fact {
  id: string;
  fact_type: string;
  value: Record<string, unknown>;
  status: string;
  source_excerpt: string | null;
}
export interface Profile {
  full_name: string;
  phone_e164: string;
  city: string | null;
  area: string | null;
  email: string | null;
  job_search_status: string | null;
  needs_refresh: boolean;
  completeness_pct: number;
  facts: Fact[];
}
export interface Consent {
  id: string;
  purpose_label_ar: string;
  granted_at: string;
  withdrawn_at: string | null;
}

export const getProfile = (token: string) => call<Profile>('/v1/me/profile', { token });
export const updateProfile = (body: Record<string, string>, token: string) =>
  call<Profile>('/v1/me/profile', { method: 'PATCH', token, body });
export const actOnFact = (id: string, action: 'confirm' | 'delete', token: string) =>
  call<unknown>(`/v1/me/facts/${encodeURIComponent(id)}`, { method: 'PATCH', token, body: { action } });
export const getConsents = (token: string) => call<Consent[]>('/v1/me/consents', { token });
export const withdrawConsent = (id: string, token: string) =>
  call<unknown>(`/v1/me/consents/${encodeURIComponent(id)}/withdraw`, { method: 'POST', token });
