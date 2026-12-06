# ADR-0002: API on Hono, with a runtime-neutral core and thin Node and Workers entries

Status: **Accepted, implemented** · 2026-12-06 · Owner approved Hono on Workers (DR-01). Replaces the brief's "Fastify" for the HTTP layer only.

## Context

The brief names Fastify, and the target host is Cloudflare Workers. Fastify had never been run there. A spike was needed before any API code grew.

## Decision

The HTTP layer is **Hono**. `apps/api/src/app.ts` builds the whole application from plain options (database, token keys, SMS sender, how to read the client IP, logger) and knows nothing about where it runs. Two small entries wrap it:

- `src/main.ts` with `src/runtime/node.ts`: a Node server for local work and any Node host;
- `src/worker.ts` with `src/runtime/workers.ts`: the Cloudflare Worker, reading the database address from the Hyperdrive binding and the caller's address from `CF-Connecting-IP`.

Zod, SQL, modules and tests are unchanged by the choice.

## Evidence

- **[V]** Unmodified **Fastify 5.12.8 cannot run in `workerd`**: its router (`find-my-way`) builds functions with `new Function`, which is blocked inside requests, and its start-up makes no progress at module start-up. Booting lazily fails with `EvalError: Code generation from strings disallowed`. Details: `docs/phase-0/TECHNOLOGY-DECISIONS.md` §5.1.
- **[V]** Hono 4 with `pg` through Hyperdrive ran against real PostgreSQL as the real login role with correct tenant context (§5.2, code in `docs/phase-0/validation/poc-workers-api`).
- **[V]** The ported API (Hono 4.13.23) passes the same test suite on Node and its Worker build runs in local `workerd` and **deployed to Preview**: bundle 453 KiB, 91 KiB gzip, start-up 11 ms. `/health/ready`, `/v1/plans`, default-deny and the OTP request answer correctly through Hyperdrive and the Supabase pooler.
- **Not tested:** `queue()` and `scheduled()` exports in a deployed Worker; password-hash timing on Workers (TD-23).

## Consequences

One deployment unit is possible. Services and repositories must stay framework-neutral so a Node host remains an option. Every route is registered in one place and a test walks the real route table (`A13`, and `contract.test.ts` C1 and C2).

## Exit

If a needed capability only works on a Node host, run `src/main.ts` there; the core does not change. Fastify returns only if Workers support improves, as a new ADR.
