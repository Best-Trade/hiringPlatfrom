# ADR-0004: Tenant isolation: one transaction per request, transaction-local context, a pooler

Status: **Accepted, implemented (gaps listed)** · 2026-12-06 · TD-09 (brief), TD-26 and TD-28 (accepted on evidence)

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

## Gaps (not yet built)

- A lint rule or test that rejects `set_config(..., false)` and `SET` without `LOCAL` (TD-28). Today the rule is a convention plus the tests above.
- A CI test with a pool of size 1 proving context never leaks to the next request (Phase 1 acceptance 5). The evidence above is from PgBouncer and the deployed probe, not from CI.

## Exit

None needed: this is a safety property, not a technology choice. Weakening it needs a new ADR and a security review.
