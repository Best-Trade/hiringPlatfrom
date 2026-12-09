import type { Logger } from './types.js';

/**
 * Structured logging with redaction. Every log line is one JSON object. Nothing reaches a line without passing through
 * `redact`, which removes by field name (anything that can hold a phone number, e-mail, one-time code, token, secret or
 * connection string) and by shape (tokens, addresses and connection strings that appear inside free text).
 * Request bodies, query strings and headers are never logged at all: the request log carries only the route pattern.
 */
const SENSITIVE_KEY =
  /phone|e164|msisdn|email|otp|token|authorization|auth_header|password|passwd|secret|cookie|pepper|jwt|api[_-]?key|connection|database_url|dsn|national_id|nid\b|salary|iban|card/i;
const REDACTED = '[redacted]';
const MAX_STRING = 500;
const MAX_DEPTH = 5;
const MAX_KEYS = 40;

const PATTERNS: [RegExp, string][] = [
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>]*@[^\s'"<>]+/gi, '[redacted-url]'], // scheme://user:password@host/...
  [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, '[redacted-jwt]'],
  [/\bBearer\s+[\w.~+/=-]{8,}/gi, 'Bearer [redacted]'],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[redacted-email]'],
  [/(?<![\w.])\+?\d[\d\s().-]{8,}\d(?![\w.])/g, '[redacted-number]'], // phone numbers, national ids, card-like digit runs
  [/\b[a-f0-9]{32,}\b/gi, '[redacted-hex]'], // hashes, hex-encoded secrets
];

// Record ids are UUIDs: they identify a row without describing a person and are what an operator searches for. Shield them from the digit rule.
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const SHIELD = /@@id(\d+)@@/g;

export function scrub(text: string): string {
  const ids: string[] = [];
  let out = text.replace(UUID, (id) => `@@id${ids.push(id) - 1}@@`);
  for (const [re, to] of PATTERNS) out = out.replace(re, to);
  out = out.replace(SHIELD, (_m, i: string) => ids[Number(i)] ?? '');
  return out.length > MAX_STRING ? `${out.slice(0, MAX_STRING)}…[truncated]` : out;
}

export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrub(value);
  if (value === null || typeof value === 'number' || typeof value === 'boolean' || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return `[${typeof value}]`;
  if (value instanceof Error) return serializeError(value);
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[max-depth]';
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, MAX_KEYS).map((v) => redact(v, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value).slice(0, MAX_KEYS)) out[k] = SENSITIVE_KEY.test(k) ? REDACTED : redact(v, depth + 1, seen);
  return out;
}

/** Name, scrubbed message, SQLSTATE and a short scrubbed stack. Database `detail` and `hint` are left out: they quote row values. */
export function serializeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { name: 'NonError', message: scrub(String(err)) };
  const code = (err as { code?: unknown }).code;
  return {
    name: err.name,
    message: scrub(err.message),
    ...(typeof code === 'string' && code.length <= 16 ? { code } : {}),
    ...(err.stack ? { stack: scrub(err.stack.split('\n').slice(1, 6).join(' | ')) } : {}),
  };
}

export type Level = 'info' | 'warn' | 'error';
export type Sink = (level: Level, line: string) => void;

/** Where lines go: standard output/error. Workers and Node both collect console output. */
export const consoleSink: Sink = (level, line) => {
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

export function createLogger(sink: Sink = consoleSink, now: () => Date = () => new Date()): Logger {
  const emit =
    (level: Level) =>
    (event: string, fields: Record<string, unknown> = {}) => {
      const body = redact(fields) as Record<string, unknown>;
      // Fixed keys come last so a field can never overwrite them.
      sink(level, JSON.stringify({ ...body, ts: now().toISOString(), level, event }));
    };
  return { info: emit('info'), warn: emit('warn'), error: emit('error') };
}
