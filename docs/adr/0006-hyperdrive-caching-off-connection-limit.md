# ADR-0006: Hyperdrive with caching off and a low origin connection limit

Status: **Accepted, implemented** · 2026-12-06 · TD-10 (near-certain on the design) plus a limit found by testing

## Context

A Worker opens a database connection for every request. Hyperdrive pools those connections near the database. Two settings matter: query caching, and how many connections it may open to the origin.

## Decision

- **Caching disabled.** Query results depend on the per-request tenant context (ADR-0004); a shared cache could return one company's rows to another.
- **Origin is the Supabase session pooler** (`aws-1-eu-west-1.pooler.supabase.com:5432`), logged in as `app_api.<project ref>`, never the owner role.
- **`origin_connection_limit` is 8**, not the default 20, set with `wrangler hyperdrive update`. The value is recorded in a comment in `apps/api/wrangler.jsonc`, because the Worker configuration cannot hold it.

## Evidence

- **[V]** At the default limit of 20, the 900-request probe returned 500s from concurrency 10 up. After lowering the limit to 8, 900 requests returned no errors and no cross-tenant answers.
- **Cause not proven.** It is consistent with the small connection allowance of the Supabase Nano session pooler, but Worker logs were not visible during that run, so this is an inference.
- **Not measured:** the limit needed on a larger Supabase plan, and latency with a production-sized load.

## Consequences

A larger Supabase plan or a different pooler mode may allow a higher limit; change it only with the probe (`apps/api/test/tools/pooler-context.ts`) re-run. The Hyperdrive id is not a secret and is in the repository; its stored password is not.

## Exit

Connect through Supabase's transaction-mode pooler or a self-run PgBouncer, or leave Hyperdrive, if the limit becomes a bottleneck. The context rule (ADR-0004) is the same in every case.
