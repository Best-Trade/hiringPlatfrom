import { redirect } from 'next/navigation';
import { ApiError, apiFetch, type ApiRequest } from './api';

// The candidate-facing calls, typed from specs/openapi/openapi.yaml. Each returns a result instead of throwing for the answers
// the screen has to explain (wrong code, quota used up, job closed). It throws ApiError only when the API cannot be reached or
// answers something that is not an API answer.

export interface Problem {
  status: number;
  code: string;
  message_ar: string;
  problem_ids: string[];
}
export type Result<T> = { ok: true; status: number; data: T } | { ok: false; problem: Problem };

export async function call<T>(path: string, req: ApiRequest = {}): Promise<Result<T>> {
  let res: Response;
  try {
    res = await apiFetch(path, req);
  } catch (e) {
    throw e instanceof ApiError ? e : new ApiError('api_unreachable');
  }
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError('api_bad_response', res.status);
    }
  }
  if (res.ok) return { ok: true, status: res.status, data: body as T };
  const p = (body ?? {}) as { code?: unknown; message_ar?: unknown; problem_ids?: unknown };
  if (res.status >= 500 || typeof p.code !== 'string') throw new ApiError('api_error', res.status);
  return {
    ok: false,
    problem: {
      status: res.status,
      code: p.code,
      message_ar: typeof p.message_ar === 'string' ? p.message_ar : 'حصل خطأ. جرّب تاني.',
      problem_ids: Array.isArray(p.problem_ids) ? p.problem_ids.filter((x): x is string => typeof x === 'string') : [],
    },
  };
}

/** A page that needs the signed-in candidate: a 401 means the token is no good, so go and renew it (or sign in). */
export function unwrapForPage<T>(r: Result<T>, next: string): T {
  if (r.ok) return r.data;
  if (r.problem.status === 401) redirect(`/session/refresh?next=${encodeURIComponent(next)}`);
  throw new ApiError(r.problem.code, r.problem.status);
}

// ---- sign-in ----
export interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}
export const requestOtp = (phone_e164: string) =>
  call<unknown>('/v1/auth/otp/request', { method: 'POST', body: { phone_e164, purpose: 'login' } });
export const verifyOtp = (phone_e164: string, code: string) =>
  call<TokenPair>('/v1/auth/otp/verify', { method: 'POST', body: { phone_e164, code } });
export const refreshTokens = (refresh_token: string) => call<TokenPair>('/v1/auth/refresh', { method: 'POST', body: { refresh_token } });
export const logoutApi = (refresh_token: string) => call<unknown>('/v1/auth/logout', { method: 'POST', body: { refresh_token } });

// ---- job ----
export interface JobDetail {
  id: string;
  slug: string;
  title: string;
  description?: string;
  category: string;
  city: string;
  area?: string | null;
  employment_type: string;
  workplace: string;
  schedule: { work_days: number[]; start_time?: string; end_time?: string; shift?: string; weekly_hours?: number };
  salary?: { min: number; max: number; basis: string } | null;
  company_name?: string | null;
  industry?: string | null;
  typical_response_days?: number | null;
  // fit_hint is deliberately not typed: the candidate screens never show a match percentage (rule C1).
}
export const getPublicJob = (slug: string) => call<JobDetail>(`/v1/public/jobs/${encodeURIComponent(slug)}`);

// ---- apply ----
export interface ApplyForm {
  job_id: string;
  questions: { id: string; qtype: 'yes_no' | 'choice' | 'text'; prompt: string; options?: string[]; required: boolean }[];
  confirm_requirements: { id: string; kind: 'must' | 'nice'; text: string }[];
  consent: {
    purpose: 'application_processing';
    text_version: string | null;
    body_ar: string | null;
    policy_version: string | null;
    policy_url: string | null;
    has_active_consent: boolean;
  };
  already_applied: boolean;
  quota: { used: number; weekly_limit: number; resets_at: string | null };
}
export const getApplyForm = (jobId: string, token: string) =>
  call<ApplyForm>(`/v1/me/jobs/${encodeURIComponent(jobId)}/apply-form`, { token });

export const grantProcessingConsent = (text_version: string, token: string) =>
  call<unknown>('/v1/me/consents', { method: 'POST', token, body: { purpose: 'application_processing', text_version } });

export interface ApplyBody {
  job_id: string;
  idempotency_key: string;
  consent: { text_version: string; policy_version: string };
  answers: { question_id: string; answer: unknown }[];
  requirement_answers: { requirement_id: string; answer: boolean }[];
}
export const createApplication = (body: ApplyBody, token: string) =>
  call<MyApplication>('/v1/me/applications', { method: 'POST', token, body });

// ---- my applications ----
export interface MyApplication {
  id: string;
  job: JobDetail;
  status: string;
  status_label_ar: string;
  submitted_at: string | null;
  next_step: unknown;
  can_withdraw: boolean;
}
export const listMyApplications = (token: string) => call<MyApplication[]>('/v1/me/applications', { token });
export const withdrawApplication = (id: string, token: string) =>
  call<MyApplication>(`/v1/me/applications/${encodeURIComponent(id)}/withdraw`, { method: 'POST', token });
export const getMyQuota = (token: string) =>
  call<{ used: number; weekly_limit: number; resets_at: string | null }>('/v1/me/application-quota', { token });
