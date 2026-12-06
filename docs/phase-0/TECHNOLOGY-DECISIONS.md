# Technology Decisions

Date: 2026-12-06 (updated after the decision-resolution pass) · Status: draft. Each row is an ADR to be split into `docs/adr/NNNN-*.md` once approved. Labels: **[V]** verified by me, **[R]** reported, **[U]** unknown.

Status values: **Accepted** (fixed by the brief or an owner decision), **Proposed** (my recommendation), **Spike** (decide on evidence), **Open** (owner or lawyer).

## 1. Decisions

| ID | Decision | Status | Why / evidence | Exit or fallback |
|---|---|---|---|---|
| TD-01 | Modular monolith, no microservices | Accepted | Brief §4 | — |
| TD-02 | Monorepo with pnpm workspaces and Turborepo | Accepted (brief) / Proposed (tool) | The earlier scaffold already uses both **[V]** | Revisit only on a measured problem |
| TD-03 | TypeScript strict everywhere, no `any` without a comment | Accepted | Brief §6 | — |
| TD-04 | Backend: Node, Fastify, Zod, `pg`, OpenAPI 3.1 | Accepted | Brief §2. The existing 9-file backend is Fastify 5 + Zod 3 + jose + pg **[V]** | See TD-05 |
| TD-05 | **API runtime on Cloudflare Workers** | **Spike done: Fastify FAILS on workerd; Hono passes. Owner decision DR-01** | **[V]** Fastify 5.12.8 throws `EvalError: Code generation from strings disallowed` in its router at route registration and its start-up never completes in `workerd` (§5). Hono 4 + `pg` + Hyperdrive(local) works against real PostgreSQL with correct tenant context (§5). | Recommended: Hono on Workers (modules, Zod, SQL, tests unchanged); alternative: Fastify as a Node service (host to choose, Cloudflare Containers unverified). |
| TD-06 | Database: Supabase **as managed PostgreSQL only** | Accepted | Brief §2. Data API disabled, no Supabase Auth, no `service_role` at runtime | Plain PostgreSQL stays portable (existing SQL uses no Supabase features) |
| TD-07 | Authentication: keep the documented custom OTP + JWT + refresh rotation; extend to staff/admin in the same design | Accepted | Brief §2; HANDOFF D-04 | — |
| TD-08 | JWT: add `exp` (required), `iss`, `aud`, `kid`; rotate secret | Proposed | S11, S17 **[V]** | Asymmetric keys if the web app must verify |
| TD-09 | One DB transaction per request, `set_config(..., true)` | Accepted | Brief §3; `session.ts` already does it **[V]** | — |
| TD-10 | Hyperdrive with **query caching disabled** | Proposed (near-certain) | Results depend on session context; Aladdin's config does it **[V]** | — |
| TD-11 | Frontend: Next.js App Router, React, Tailwind v4, shadcn/ui, Radix, TanStack Query/Table, React Hook Form, Zod, Recharts, Zustand only if needed | Accepted | Brief §2 | — |
| TD-12 | **Next.js on Cloudflare: vinext vs OpenNext** | **Spike, part 1 done: both pass the smoke criteria (§5); recommend OpenNext by default (DR-07)** | vinext is labelled **experimental** by Cloudflare sources; a "1.0" post exists (unread) **[V]**. vinext 1.4.7 needs Node ≥22, Vite ^8, React ^19.3.1 **[V npm]**. OpenNext `@opennextjs/cloudflare` 1.20.20 (published 2026-12-04) supports `next >=15.5.29 <16 || >=16.4.5` **[V npm]**. Neither is documented to support custom `queue()`/`scheduled()` handlers **[R]**. | See §3. If vinext fails any criterion, adopt OpenNext and record why. |
| TD-13 | Queue and cron handlers live in the API Worker, not the Next.js adapter | Proposed | TD-12 limitation | — |
| TD-14 | Storage: Cloudflare R2, private buckets, signed URLs | Accepted | Brief §2 | Provider interface isolates it |
| TD-15 | Bot protection: Turnstile on OTP, lead form, report; WAF rate rules | Accepted | Brief §2; OTP abuse = SMS cost (GAPS #13) | — |
| TD-16 | Tests: Vitest, Playwright, PostgreSQL integration, API integration, ESLint, `tsc` | Accepted | Brief §2. The existing backend uses `node:test`; migrate **separately** from any feature | — |
| TD-17 | SQL suites run on **real PostgreSQL** in CI; PGlite stays as a quick local check | **Accepted** (owner: PGlite is not proof). Done locally, see `POSTGRES-VALIDATION-PLAN.md` | PGlite 0.6.1 is not PostgreSQL (the HANDOFF says nothing ran on a real database) **[V]** | — |
| TD-18 | PostgreSQL version: target **17** (Supabase), CI matrix 16 + 17 | Proposed (DR-06) | **[V]** Suites pass on 16.16 and Supabase 17.12; Supabase images offer 15 and 17, no 16; 15 untested | Drop 16 once the owner confirms 17 |
| TD-19 | Zod: one major version across the repo | Proposed | Backend uses 3.25; latest is 4.6.7 **[V npm]**. Upgrade is a separate change | — |
| TD-20 | TypeScript pinned to 5.9 until lint tooling supports newer | Proposed | Earlier session found lint tooling unsupported on ≥6.1 **[R]**; latest is 7.0.2 **[V npm]** | Revisit after Phase 1 |
| TD-21 | Providers behind interfaces: SMS, AI (extraction, matching), payments, storage, email | Accepted | Brief §5 | Choice is open (U-07) |
| TD-22 | Observability: structured JSON logs with redaction and request IDs; error tracking | Proposed | Current backend has `logger:false` **[V]** | Tool choice open |
| TD-23 | Staff/admin password hashing: choose by running candidates on the target runtime | Spike | Native Argon2 add-ons do not load on Workers **[R]** | Web Crypto PBKDF2 with high iterations is a fallback |
| TD-24 | Company route prefix **`/company`** | **Accepted** (owner) | 40 `/employer` operations rename with 0 collisions against 29 existing `/company` ones **[V]** | Rename in the copied specs and the code, as one reviewed commit |
| TD-25 | UI language: Arabic only, strings in one catalogue, no locale routing | Proposed | Mock-ups are Arabic; G2 wants one string location **[R]** | Add i18n later if English is required |
| TD-26 | A connection pooler is mandatory on Workers: Hyperdrive (caching off) or Supavisor/PgBouncer in transaction mode; one client per request | **Accepted by evidence** | **[V]** 161 of 300 requests failed without one (`too many clients`), 0 with PgBouncer; context isolation held through the pooler (2,000 clients, 0 leaks) | — |
| TD-27 | The API login role has `search_path = app, public` set at **role** level | **Accepted by evidence** | **[V]** without it `INSERT INTO job_requirements` fails (trigger uses unqualified names); with it the cross-company foreign key correctly blocks S4 | — |
| TD-28 | Ban session-level settings: lint rule and test against `set_config(...,false)` and `SET` without `LOCAL` | **Accepted by evidence** | **[V]** negative control C7 shows the leak | — |

## 2. Version baseline (npm registry, 2026-12-06 **[V]**)

Compatibility **between** these has **not** been tested. Pin exact versions in Phase 1 after the spikes.

| Package | Latest | Notes |
|---|---|---|
| Node.js | local 20.19.6 | **Needs ≥ 22.12** for wrangler and vitest 5; repo pins ≥ 22.13 |
| pnpm | 12.26.0 (local 9.0.0) | Repo pins 11.29.0; the earlier session reported pnpm 12 did not start under the bundled corepack **[R]** |
| next | 16.5.0 | Satisfies both adapters' ranges |
| vinext | 1.4.7 (2026-11-26) | Peers: `vite ^8`, `react ^19.3.1`, `@vitejs/plugin-rsc ^0.5.37`, `react-server-dom-webpack ^19.3.1` |
| @opennextjs/cloudflare | 1.20.20 (2026-12-04) | Peers: `next`, `wrangler ^4.148` |
| react / react-dom | 19.3.1 | |
| vite | 8.4.1 | |
| tailwindcss | 4.3.5 | Check shadcn/ui RTL support |
| fastify | 5.12.8 | Same major as the current backend |
| hono | 4.13.23 | Fallback only |
| zod | 4.6.7 | Backend uses 3.25.x |
| typescript | 7.0.2 | See TD-20 |
| vitest | 5.1.2 | Node ^22.12 |
| @playwright/test | 1.65.2 | |
| wrangler | 4.171.0 | Node ≥ 22.12 |
| @tanstack/react-query | 5.108.5 | |
| pg | 8.23.1 | |
| jose | 6.3.0 | Backend uses 5.x |
| eslint | 10.16.0 | Check plugin support |
| turbo | 2.11.14 | |

## 3. Spike definitions (Phase 1, timeboxed, no production resources)

**S-A  Next.js adapter.** Same tiny app built with vinext and with OpenNext, both run in `workerd`, then deployed to **Preview only** (after approval to create it). Criteria, all required:
1. Builds and runs in `workerd`.
2. Arabic RTL page with a **self-hosted** font (no runtime CDN fonts).
3. Server-rendered public job page; Server Component reads from the API through a **service binding**.
4. Protected route reading an `HttpOnly` cookie; a Server Action calling the API.
5. `next/image` or an alternative, middleware/proxy, and an ISR/cache behaviour we actually intend to use.
6. How bindings are configured (the two sources disagree **[R]**), and that cache or KV bindings do not leak per-user data.
7. Record deployment size, cold start, build time. If vinext fails any item, bring the evidence and switch to OpenNext; do not carry vinext risk silently.

**S-B  API on Workers.** `/v1/plans`, the OTP flow and one tenant route in `workerd` against real PostgreSQL through Hyperdrive local mode, then Preview. Criteria: Fastify via `httpServerHandler` works with `nodejs_compat`; the `jose`, `zod`, `node:crypto` paths work; **session context does not leak between requests**; a role with `BYPASSRLS` is refused at startup (earlier session tested this idea **[R]**); client IP available from the service binding; `queue()` and `scheduled()` handlers can be exported from the same Worker; password-hash candidates measured (TD-23). If Fastify fails, switch the HTTP layer to Hono and record why.

**Status after this pass:** the local halves of S-A and S-B were executed (results in §5). The halves that need Cloudflare Preview (deployed Worker, service binding, real Hyperdrive, queue/cron handlers in a deployed Worker) are **not run** and need approval and a separate account (DR-08).

## 4. Status of the spikes

| Spike | Local half | Needs Preview |
|---|---|---|
| S-A Next.js adapter | done, both adapters pass the smoke criteria (§5.3) | font, server action, service binding, cache, deployed size and cold start |
| S-B API on Workers | done: **Fastify fails, Hono passes** (§5.1, §5.2) | queue/cron exports, real Hyperdrive, hash timing |
| PostgreSQL 16/17 integration | done (`POSTGRES-VALIDATION-PLAN.md`) | hosted Supabase checks |

## 5. Proof-of-concept results (run 2026-12-06, local, synthetic data; code in `docs/validation/poc-*`)

Machine: Windows 11, Node 22.21.0, wrangler 4.171.0 (`workerd` local), Docker Desktop. **No external resource was created.** All entries below are **[V]** unless marked.

### 5.1 Fastify on Cloudflare Workers: **fails** (S-B)

| Step | Result |
|---|---|
| `httpServerHandler` + `nodejs_compat` + `enable_nodejs_http_server_modules`; Fastify booted with top-level `await app.ready()` | Worker refuses to start: `Top-level await in module is unsettled` |
| Boot lazily inside the first request | After 10 s `FastifyError: Plugin did not start in time`; root cause `EvalError: Code generation from strings disallowed for this context` at `new Function` in `find-my-way` (`HandlerStorage._compileCreateParamsObject`) |
| Platform probe | `new Function` **works at module start-up and is blocked inside requests**. `process.nextTick`, `setImmediate`, `queueMicrotask` and timers work inside requests, but Fastify's start-up (avvio) makes no progress at module start-up, so its routes cannot be registered while eval is still allowed |
| Caching the boot promise across requests | workerd rejects a promise created in one request and awaited in another |

Conclusion: **unmodified Fastify cannot run on Workers.** Cloudflare's documentation names Express and Koa only; this test shows why Fastify is missing.

### 5.2 Hono on Workers with PostgreSQL (S-B alternative): **passes**

Worker `docs/validation/poc-workers-api/src/hono.mjs`: Hono 4, `pg` 8.23.1 through the Hyperdrive **local** binding to PostgreSQL 16 as the real login role `app_api`. One `pg.Client` per request: `BEGIN`, one `set_config(...,true)` call, query, `COMMIT` or `ROLLBACK`, `end()` in `finally`.

| Check | Result |
|---|---|
| Health route; role is not superuser and not `BYPASSRLS` | pass |
| Company A context sees 2 jobs, company B sees 1, **no context sees 0** | pass |
| 300 concurrent alternating requests, **no pooler** | 0 wrong views, but **161 failed** with `sorry, too many clients already` (each request opens a database connection) |
| Same test through PgBouncer in transaction mode (pool of 10) | **0 wrong, 0 errors**, repeated twice |
| Bundle | 259 KiB, 56 KiB gzip |
| **Not tested** | `queue()` / `scheduled()` exports in a deployed Worker; `jose`, `zod`, `node:crypto` inside this Worker; password-hash timing (TD-23); real Hyperdrive |

### 5.3 Next.js on Cloudflare (S-A, local half)

The same small app in both: Arabic RTL root layout, server-rendered home page, API route, `middleware.ts` protecting `/company/*` by cookie, a 404.

| Criterion | OpenNext 1.20.20 (Next 16.5.0) | vinext 1.4.7 (Vite 8.4.1) |
|---|---|---|
| Build | 13 s, works **on Windows** | 6 s, after `vinext init --platform=cloudflare` (it asks for cache, data-cache and image choices; exits with code 2 without them) |
| Runs in `workerd` | yes | yes |
| `<html lang="ar" dir="rtl">` server-rendered | pass | pass |
| API route | pass | pass |
| Middleware redirect (307 to `/login`), cookie lets the request through | pass | pass |
| 404 | pass | pass |
| Worker size | 4.2 MiB, **910 KiB gzip** | about 0.95 MiB, **about 307 KiB gzip** (my own estimate from the build output) |
| Maturity | Cloudflare's adapter **[R]** | labelled experimental **[R]** |
| **Not tested** | self-hosted font, server action, service binding to the API, `next/image`, ISR/cache, `queue()`/`scheduled()`, deployed behaviour | same |

Recommendation (DR-07): OpenNext by default; vinext is viable and much smaller, so re-test it when it leaves experimental status.

### 5.4 PostgreSQL integration, transactions and connections

See `POSTGRES-VALIDATION-PLAN.md` (PostgreSQL 16.16 and Supabase's 17.12 image; every suite; 16 attack probes; context tests; PgBouncer with 2,000 clients; catalog audit).

### 5.5 Supabase PostgreSQL connectivity

| Check | Result |
|---|---|
| Supabase's own PostgreSQL 17.12 image: migrations as its non-superuser `postgres` role, all suites, all probes | **pass** |
| Supabase Data API roles have no access to schema `app` | **pass** on that image |
| A **hosted** project: Supavisor, SSL, region, plan features, `BYPASSRLS` for the migration owner on the hosted platform | **[U] not testable** without creating an external resource, which is not allowed. Stand-in: PgBouncer transaction mode (§5.2) |

## 6. Risks of these choices

- The two risky pieces were tested: Fastify on Workers **failed**, vinext **passed the smoke test but is experimental**. The fallbacks (Hono, OpenNext) are proven locally and cheap **only because we decide before building features**.
- A fast-moving dependency set (TypeScript 7, pnpm 12, Vitest 5, ESLint 10): pin exactly, upgrade deliberately.
- Supabase and Cloudflare process data abroad; see U-02.
