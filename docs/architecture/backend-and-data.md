# Backend and data

## Layout

```
apps/api/src/
  app.ts           middleware order, PUBLIC_ROUTES, mounts the modules
  bootstrap.ts     app options from a validated environment (shared by both entries)
  main.ts          Node entry (local)
  worker.ts        Workers entry
  http/
    route-kit.ts   requireActor, idParam, readBody, readQuery, ModuleDeps
    errors/        catalog (code -> status + Arabic), HttpError + fail(code), problem+json
  db/              Db interface, session context, transaction helper, BaseRepository
  shared/          Zod building blocks, presenters, cursor, StaffAccess (role from the database)
  auth/            JWT, OTP, password, TOTP, SMS primitives
  modules/<name>/
    *.routes.ts    parse, validate, actor gate, open the session, call the service
    *.service.ts   business rules; built per request with the transaction
    *.repository.ts SQL only, parameterised; extends BaseRepository
    presenter.ts   row -> response shape
    schemas.ts     Zod request schemas
    index.ts       public surface of the module
  views/           read-only composition (when needed)
  jobs/            queue consumers and cron handlers (when needed)
```

Moved into this shape on 2026-12-09 with no change to URLs or response shapes. `pnpm check:modules` enforces the
dependency rules of [modules.md](modules.md).

## Request pipeline

1. Assign a request ID.
2. Authenticate the token, unless the route is declared public. **Routes are private by default** (already true).
3. Open one transaction and set the session context.
4. Confirm the actor is still valid in the database (see [security.md](security.md)).
5. Validate input with Zod.
6. Run the service.
7. Commit; map errors to `application/problem+json`.

## Session context contract

Taken from the existing specification. It is mandatory.

- Values (`app.actor_kind`, `app.company_id`, `app.candidate_id`, `app.user_id`) come only from a verified token. Identifiers in the body, query or headers are ignored.
- One request is one transaction, and values are set with `set_config(..., true)`. A session-level `SET` is forbidden.
- With no context, the application role sees no tenant data.
- The browser never connects to the database. Schema `app` is not exposed through the Supabase Data API, and the `service_role` key is not used by the application.

## Connections

| Role | Used by | Notes |
|---|---|---|
| Login role that is a member of `app_user` | API | No `BYPASSRLS`. The login role is still to be created per environment |
| Login role that is a member of `app_jobs` | Cron handlers | No table access; may run specific functions only |
| Migration role (`BYPASSRLS`) | Migration step only | Never configured in the application |

- On Workers: one client per request through Hyperdrive. The existing `Db` interface isolates this change.
- **Hyperdrive query caching is disabled.** Results depend on session context, so caching by query text could serve one tenant's rows to another.
- Locally and in tests, the same `Db` interface runs on `pg` or PGlite.

## Contracts

- `specs/openapi` is the contract. Change the specification first, then the code.
- Base path is `/v1`, as specified. The current server does not have it yet.
- `packages/api-client`: types generated from OpenAPI, used by the web app.
- `packages/validators`: Zod request schemas shared by API and web forms.
- Contract tests validate real responses against the specification.
- Money is a number in EGP; times are ISO 8601 UTC.

**Specification gaps to close before building the related feature:** multi-apply with idempotency keys and partial success; interview apology and absence response; candidate field preferences with exploration; compulsory screening answers; salary exception approval.

## Errors

Keep the existing shape: `{ type, title, status, code, message_ar }`, with stable `code` values. Database functions raise the code; the API maps it. Unknown errors return `internal_error` and reveal nothing. A resource belonging to another company returns the same 404 as a missing one (G9).

## Transactions and side effects

- Anything that must be atomic happens in one transaction.
- External calls never happen inside a transaction.
- For messages that must not be lost: insert the `notifications` row (status `queued`) inside the transaction, publish to the queue after commit, and let a scheduled sweep re-publish rows left behind. This needs job functions, because `app_jobs` has no table access.
- Queue consumers, webhooks and application submission are idempotent.

## Scheduled work

Each task is a database function or an API service, started by Cron.

| Task | Frequency | Function today |
|---|---|---|
| Subscription state changes | Daily | `enforce_subscription_states` |
| Subscription reminders | Daily | `subscriptions_to_remind` |
| Verification renewal notices | Daily | `verification_renewal_due` |
| Report escalation | Hourly | `escalate_overdue_reports` |
| Authentication cleanup | Daily | `purge_auth_artifacts` |
| Employee document purge | Daily | `purge_expired_employee_documents` (and delete the stored file) |
| Job and offer expiry | Hourly | to be written |
| Interview reminders | Every 15 minutes | to be written |
| Recording deletion, except legal hold | Daily | to be written |
| Stale data notices, inactive accounts | Daily | to be written |
| Appeal and deletion deadlines, review reminders, stipend reminders | Daily | to be written |
| Company average response time | Daily | to be written |

Scheduled work is not exposed as a public HTTP endpoint.

## Files (R2)

- Private buckets only. Object keys are random and contain no personal data.
- Access goes through the API, which authorizes, logs, then issues a short-lived link (5 minutes for recordings).
- Company documents open through `open_company_document`, employee documents through `open_employee_document`.
- Validate type and size on upload (company documents: PDF or image, 10 MB). Treat all content as untrusted.
- Downloading a recording requires a written reason.

## AI and providers

SMS, AI, storage and payment each sit behind an interface, as `SmsSender` already does. AI output is written only to `match_results`, `requirement_checks` and extracted facts, always with `model_version` and `prompt_version`. Send the least identifying data possible. A fixed evaluation set must pass before a model or prompt changes.

The scoring formulas (match, coverage, evidence confidence) are defined in the technical specification and are implemented as tested code, not left to a prompt.

## Logging

Structured JSON with request ID, route, status, duration, actor type and internal identifiers. **Never log** request bodies, phone numbers, codes, tokens, CV text or secrets. Business audit goes to `audit_log`, which is separate from operational logs.

## Testing

| Level | Tool | Runs on |
|---|---|---|
| SQL rules and isolation | Existing SQL suites plus new ones | Real PostgreSQL in CI, same major version as the Supabase project (to confirm); PGlite for quick local runs |
| API | `node:test` (existing) | PGlite, and PostgreSQL in CI |
| Cross-company access on every company route | API tests | Same |
| Contract | OpenAPI validation | Same |
| Unit | Vitest for new packages and web | Node |
| End to end | Playwright, 360px and desktop | Local stack |
