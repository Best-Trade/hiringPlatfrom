# ADR-0008: Structured JSON logs with redaction; no personal data in URLs

Status: **Accepted, implemented** · 2026-12-06 · TD-22 (the tool for error tracking is still open)

## Context

The data is personal data of Egyptian job seekers (Law 151/2020). Logs are retained by a third party and read by people who should not see it.

## Decision

- One JSON object per line from `apps/api/src/logging.ts`, written to the console sink (Workers Logs captures it).
- **Redaction twice**: by **key** (`authorization`, `cookie`, `token`, `password`, `otp`, `code`, …) and by **shape** (JWTs, e-mail addresses, phone-like numbers, URLs with credentials, long hex strings). UUIDs are kept so rows can be traced.
- Every response carries `x-request-id`; the request line logs the route **pattern**, status, duration, `request_id` and the Cloudflare ray id, never the body or the raw path of a parametrised route.
- Unexpected errors log type, message and a redacted stack; clients get a generic problem+json.
- **Personal data never goes in a URL.** Cloudflare's own `$workers.event.request.url` field records the raw URL, which the application cannot redact. Phones and e-mails travel in request bodies.

## Evidence

- **[V]** `logging.test.ts` (L1–L11) covers nested keys, shapes, errors with causes, UUID preservation, and that a request line contains no body.
- **[V]** Live in Preview: Workers Logs enabled with `head_sampling_rate: 1`; request lines appear with `request_id`. The Free plan allows 0.5 GB of logs a day.
- A CI failure taught one rule: the secret scan reads tracked files, so test tokens are built at run time.

## Consequences

Anything new that logs must go through the logger. Sampling and retention will need a decision before real traffic (cost and Law 151 retention).

## Exit

Change the sink to an external log service by replacing `consoleSink`; the redaction stays in front of any sink.
