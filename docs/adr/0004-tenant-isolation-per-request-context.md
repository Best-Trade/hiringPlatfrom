# ADR-0004: Tenant isolation: one transaction per request, transaction-local context, a pooler

Status: **Accepted, implemented** · 2026-12-06 · TD-09 (brief), TD-26 and TD-28 (accepted on evidence)

## Context

Company data is separated by row-level security that reads settings such as `app.company_id`. If a setting from one request survived into another request on a pooled connection, one company would see another's rows.

## Decision

1. **Every request is exactly one database transaction.** `withSession` (`apps/api/src/db/session.ts`) starts it, sets the context with `set_config(name, value, true)` (transaction-local) from the **verified token only**, runs the work, then commits or rolls back. Nothing from a body, query string or header can set it.
2. **Session-level settings are banned**: no `set_config(..., false)`, no `SET` without `LOCAL`.
3. SQL is never built from strings; values are parameters (enforced by a lint rule in `packages/config/eslint.js`).
4. **A connection pooler is mandatory on Workers**, because each request opens its own connection (ADR-0006).

## Evidence

- **[V]** Phase 0: 300 concurrent alternating requests with no pooler: 161 failed with `too many clients`; through PgBouncer in transaction mode, 0 wrong and 0 errors, and across 2,000 clients there were 0 leaks. A negative control with a session-level setting showed the leak.
- **[V]** This build, against the deployed Preview (Worker, Hyperdrive, Supabase pooler): 900 concurrent requests at concurrency 10, 30 and 60, interleaving company A's owner, company B's owner and a recruiter. Every answer matched its own caller; none belonged to another tenant. The probe is `apps/api/test/tools/pooler-context.ts` (manual: it needs a live deployment).
- **[V]** Tests `A10` (context gone after the request, no rows without context) and `A7` (company identifiers in query, body or header are ignored).

## Consequences

Every route runs inside `withSession`. Anything long-running or streaming must reopen a session per step.

## Guards added after the first version

- **[V]** A lint rule in `packages/config/eslint.js` rejects `set_config(..., false)` (or a parameter in the last place) and `SET` without `LOCAL` in any string passed to `query()` (TD-28). `packages/config/test/sql-guard.test.js` has 14 cases, including the allowed `SET LOCAL` and `set_config(..., true)` forms.
- **[V]** `apps/api/test/pool/pool-of-one.test.ts` runs the real API code on real PostgreSQL through a pool of **one** connection (CI job `pool-isolation`, PostgreSQL 17): 300 alternating requests from different companies each see only their own rows, a request after a context-bearing one sees none, and a negative control with a session-level setting leaks, so the test would notice a regression. Changing `set_config(..., true)` to `false` in `session.ts` makes it fail.

## Still not covered

- The lint rule reads string literals; SQL assembled elsewhere would escape it (the other rule, no string-built SQL, already forbids that).

## Exit

None needed: this is a safety property, not a technology choice. Weakening it needs a new ADR and a security review.
