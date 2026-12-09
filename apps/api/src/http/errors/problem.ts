import type { Context } from 'hono';
import { HttpError } from './app-error.js';
import { ERRORS, isErrorCode, type ErrorCode } from './catalog.js';

/** The application/problem+json body every error answers with. `extra` adds fields such as problem_ids. */
export function problem(c: Context, status: number, code: string, message_ar: string, extra: Record<string, unknown> = {}): Response {
  return c.newResponse(JSON.stringify({ type: 'about:blank', title: code, status, code, message_ar, ...extra }), status as 400, {
    'content-type': 'application/problem+json',
  });
}

/** A problem answer for a catalogue code, for routes that answer an outcome without throwing. */
export function problemFor(c: Context, code: ErrorCode, extra?: Record<string, unknown>): Response {
  const e = ERRORS[code];
  return problem(c, e.status, code, e.message_ar, extra);
}

const INVALID_INPUT_PG = new Set(['23514', '22P02', '23502', '23503']);

/** Turns anything thrown into one problem answer: our errors, Zod errors, PostgreSQL errors and database rule codes. */
export function sendError(c: Context, err: unknown): Response {
  if (err instanceof HttpError) return problem(c, err.status, err.code, err.message_ar, err.extra);
  const e = err as { code?: string; message?: string; status?: number; issues?: unknown };
  let code: ErrorCode = 'internal_error';
  if (e.issues) code = 'invalid_input';
  else if (e.code === '42501' || /row-level security/i.test(e.message ?? '')) code = 'forbidden';
  else if (e.code === '23505') code = 'conflict';
  else if (e.code !== undefined && INVALID_INPUT_PG.has(e.code)) code = 'invalid_input';
  else if (e.code === 'P0001' || typeof e.message === 'string') {
    // The database raises '<code>' or '<code> (details)'; only codes in the catalogue are answered as such.
    const key = (e.message ?? '').split(/[\s(]/)[0] ?? '';
    if (isErrorCode(key)) code = key;
  }
  if (code === 'internal_error' && e.status && e.status >= 400 && e.status < 500) {
    return problem(c, e.status, 'bad_request', ERRORS.bad_request.message_ar);
  }
  return problemFor(c, code);
}
