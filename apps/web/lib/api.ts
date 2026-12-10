import { getCloudflareContext } from '@opennextjs/cloudflare';

// How server code reaches the API. On Cloudflare it is the service binding `API` (a Worker cannot call another
// workers.dev Worker by its public URL). Anywhere else (local `next dev`, `next start`, tests) it is API_URL.
// The browser never talks to the API: the web server does, so no API address or token is exposed to the page.

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 8000;

export interface ApiRequest {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** A file upload; sent as multipart instead of `body`. */
  form?: FormData;
  /** The candidate's access token. It is read from an httpOnly cookie on the web server and never reaches the page. */
  token?: string;
}

export async function apiFetch(path: string, req: ApiRequest = {}): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (req.token) headers.authorization = `Bearer ${req.token}`;
  if (req.body !== undefined) headers['content-type'] = 'application/json';
  const init = {
    method: req.method ?? 'GET',
    headers,
    body: req.form ?? (req.body === undefined ? undefined : JSON.stringify(req.body)),
    // A file takes longer than a JSON call.
    signal: AbortSignal.timeout(req.form ? TIMEOUT_MS * 4 : TIMEOUT_MS),
  };
  let binding: Fetcher | undefined;
  try {
    binding = (getCloudflareContext().env as { API?: Fetcher }).API;
  } catch {
    binding = undefined; // not running on Cloudflare
  }
  if (binding) return binding.fetch(new Request(`https://api.internal${path}`, init));
  // `pnpm dev` runs the API on :3000, so the web app finds it without configuration.
  const base = process.env.API_URL ?? (process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:3000' : undefined);
  if (!base) throw new ApiError('api_not_configured');
  return fetch(new URL(path, base), { ...init, cache: 'no-store' });
}

export interface PublicJob {
  id: string;
  slug: string;
  title: string;
  description?: string;
  city: string;
  area?: string | null;
  employment_type: string;
  workplace: string;
  salary?: { min: number; max: number; basis: string } | null;
  company_name?: string | null;
  industry?: string | null;
}

export interface JobsPage {
  items: PublicJob[];
  next_cursor: string | null;
}

/** Only these filters are passed on, whatever the address of the page contains. */
const FILTERS = ['q', 'category', 'city', 'employment_type', 'workplace', 'cursor'] as const;
export type JobsQuery = Partial<Record<(typeof FILTERS)[number], string>>;

export async function listPublicJobs(query: JobsQuery): Promise<JobsPage> {
  const qs = new URLSearchParams();
  for (const key of FILTERS) {
    const value = query[key];
    if (value) qs.set(key, value);
  }
  let res: Response;
  try {
    res = await apiFetch(`/v1/public/jobs${qs.size ? `?${qs}` : ''}`);
  } catch (e) {
    throw e instanceof ApiError ? e : new ApiError('api_unreachable');
  }
  if (!res.ok) throw new ApiError('api_error', res.status);
  const body = (await res.json().catch(() => null)) as Partial<JobsPage> | null;
  if (!body || !Array.isArray(body.items)) throw new ApiError('api_bad_response', res.status);
  return { items: body.items, next_cursor: body.next_cursor ?? null };
}
