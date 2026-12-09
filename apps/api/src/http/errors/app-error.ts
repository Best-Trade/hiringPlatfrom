import { ERRORS, type ErrorCode } from './catalog.js';

/** An error with a known answer: status, stable code, Arabic message, and optional extra fields for the problem body. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    public message_ar: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

/** The error for a catalogue code. `throw fail('job_not_draft')` answers 409 with the catalogue's message. */
export function fail(code: ErrorCode, extra?: Record<string, unknown>): HttpError {
  const e = ERRORS[code];
  return new HttpError(e.status, code, e.message_ar, extra);
}

export const forbidden = () => fail('forbidden');
export const unauthorized = () => fail('unauthorized');
export const notFound = () => fail('not_found');
