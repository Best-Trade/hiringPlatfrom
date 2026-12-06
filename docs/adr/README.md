# Architecture decision records

One file per decision that is expensive to reverse. Each says what was decided, why, the evidence, and how to back out. A decision that changes gets a **new** record that supersedes the old one; the old one stays, marked `Superseded by`.

Status: **Accepted** (the owner decided, or the brief fixed it), **Accepted, implemented** (also built and tested here), **Proposed** (recommended, not yet decided by the owner), **Superseded**.

Evidence labels used in the records: **[V]** verified by running it in this project, **[R]** reported by a source and not run here.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-modular-monolith-monorepo.md) | Modular monolith in a pnpm and Turborepo monorepo, strict TypeScript | Accepted |
| [0002](0002-api-on-hono-runtime-neutral.md) | API on Hono, with a runtime-neutral core and thin Node and Workers entries | Accepted, implemented |
| [0003](0003-supabase-as-managed-postgres.md) | Supabase as managed PostgreSQL only; least-privilege roles; Data API off | Accepted, implemented |
| [0004](0004-tenant-isolation-per-request-context.md) | Tenant isolation: one transaction per request, transaction-local context, a pooler | Accepted, implemented (gaps listed) |
| [0005](0005-authentication-and-token-rules.md) | Own OTP sign-in and JWT access tokens, hardened, default deny | Accepted, implemented (owner confirmation of signing pending) |
| [0006](0006-hyperdrive-caching-off-connection-limit.md) | Hyperdrive with caching off and a low origin connection limit | Accepted, implemented |
| [0007](0007-openapi-is-the-contract.md) | The OpenAPI documents are the API contract, checked by a test | Accepted, implemented |
| [0008](0008-structured-logging-and-redaction.md) | Structured JSON logs with redaction; no personal data in URLs | Accepted, implemented |
| [0009](0009-web-app-arabic-rtl-first.md) | Web app: Next.js App Router, Arabic right-to-left, self-hosted font, 360 px first | Accepted, skeleton built |
| [0010](0010-nextjs-on-cloudflare-adapter.md) | Next.js on Cloudflare: OpenNext or vinext | **Proposed**, recommending OpenNext (owner decision DR-07 open; spike done) |
| [0011](0011-testing-on-real-postgresql.md) | Testing: real PostgreSQL is authoritative; PGlite for speed | Accepted, implemented |
| [0012](0012-environments-and-data.md) | Environments: Local, Preview, Production; synthetic data only; public repository | Accepted |

## Where each earlier decision ended up

`docs/phase-0/TECHNOLOGY-DECISIONS.md` (TD-nn) and `DECISION-REGISTER.md` (DR-nn) hold the Phase 0 reasoning and stay as history.

| Earlier id | Record | Earlier id | Record |
|---|---|---|---|
| TD-01, TD-02, TD-03 | 0001 | TD-16, TD-17, TD-18 | 0011 |
| TD-04, TD-05, DR-01 | 0002 | TD-22 | 0008 |
| TD-06, TD-27 | 0003 | TD-25 | 0009 |
| TD-09, TD-26, TD-28 | 0004 | RD-11, RD-12, DR-08 | 0012 |
| TD-07, TD-08, DR-19 | 0005 | | |
| TD-10 | 0006 | | |
| TD-11 | 0009 | | |
| TD-12, DR-07 | 0010 | | |

Not yet recorded because not yet built or decided: TD-13 (queue and cron handlers in the API Worker), TD-14 (R2 storage), TD-15 (Turnstile), TD-19 (one Zod major), TD-20 (TypeScript 5.9), TD-21 (providers behind interfaces), TD-23 (password hashing on the target runtime), TD-24 (the `/company` prefix, already applied to the specs). Each gets a record when it is built.

## Template

```
# ADR-NNNN: Title
Status · Date · Who decided
## Context      what forced a decision
## Decision     what we do, in one short paragraph
## Evidence     what was run or measured, and what was not
## Consequences what gets easier, what gets harder, what must now be true
## Exit         how to back out, and what would trigger it
```
