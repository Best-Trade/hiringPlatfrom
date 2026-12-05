# Architecture

Multi-tenant recruitment platform: a **modular monolith** in a monorepo. Arabic (RTL), mobile first, first market Egypt.

| Document | Covers |
|---|---|
| This page | System shape, frontend boundaries, repository layout, environments |
| [modules.md](modules.md) | Module boundaries, ownership, dependencies, communication |
| [backend-and-data.md](backend-and-data.md) | API layers, contracts, database access, jobs, files, logging |
| [security.md](security.md) | Authentication, authorization, tenant isolation, hardening plan |
| [decisions.md](decisions.md) | Accepted, proposed and open decisions |

Related: [Phase 0 audit](../audit/PHASE-0-AUDIT.md), [specification import](../technical/SPEC-IMPORT.md), imported product documents in [docs/product/source](../product/source/).

**Status:** this describes the target. Only what is listed under "Exists today" is built.

## Exists today

| Item | State |
|---|---|
| `supabase/migrations`, `supabase/tests` | Imported, unchanged, passing on PGlite. Never run on a real server |
| `specs/openapi` | Imported. 164 operations specified |
| `apps/api` | Fastify, 7 operations, 26 passing tests |
| Monorepo tooling | pnpm workspace, Turborepo, ESLint, Prettier; see the root [README](../../README.md) |
| `packages/config` | Shared TypeScript and ESLint settings |
| `apps/web`, other packages, CI | Not created |

## System shape

```
Browser
  │ HTTPS
  ▼
web Worker  (Next.js on vinext)        pages, server rendering, session cookies, forwarding
  │ Cloudflare service binding
  ▼
api Worker  (Fastify)                  all business rules; the only holder of database access
  │ Hyperdrive, caching OFF
  ▼
Supabase PostgreSQL                    schema `app`, RLS, constraints, security functions

api also uses:  R2 (private files) · Queues (async work) · Cron Triggers (scheduled work)
```

One deployable owns the business logic. The web app is a client of it, not a second backend.

Running the API on Workers is **not yet proven** (see [decisions.md](decisions.md), D-03). The shape above holds if the API instead runs on a Node host; only the link between web and API changes.

## Frontend boundaries

```
apps/web/src/
  app/
    (public)/      home, search, job details, SMS link pages
    (candidate)/   profile, applications, consents, appeals
    (company)/     jobs, applicants, shortlist, subscription, verification
    (admin)/       verification, job review, reports, settings
  features/<module>/   components, queries, forms for one module
  lib/                 API client, session, formatting
```

- Each route group has its own layout, error boundary and loading state, and requires its own actor type.
- Route guards improve the experience only. **The API is the authorization boundary.**
- A feature imports shared packages and `lib`, never another feature's internals.
- Server data: TanStack Query. Forms: React Hook Form with Zod. Zustand only for state spanning pages, for example the multi-apply selection.
- The web app has no database driver and no Supabase data client.

**Rules from the specification that shape the design system**

- RTL with CSS logical properties; all text in one catalogue; currency shown as `ج.م`; dates in `Africa/Cairo`.
- Every screen has loading, empty, error and success states (G1). Errors keep what the user typed.
- Usable at 360px width, touch targets at least 44px (G3).
- No percentage or combined score on any candidate screen (G4). The apply button is never disabled because of a requirement (G5).
- Consent boxes are never pre-checked (G6). Irreversible actions ask for confirmation (G8).

G1 to G10 are marked "proposed" in the source and still need the owner's confirmation.

## Repository layout

```
apps/api/            exists
apps/web/            Phase 3
packages/config/     exists
packages/            ui, validators, api-client  (created when first used)
specs/openapi/       exists
supabase/            migrations, tests; seed later
docs/                architecture, audit, technical, product/source
tests/e2e/           Playwright, later
.github/workflows/   Phase 2
```

## Environments

| | Development and preview | Production |
|---|---|---|
| Runs on | Localhost, Cloudflare preview | Cloudflare production |
| Database | One shared Supabase development project | Separate project |
| Data | **Synthetic only** | Real |
| Secrets, buckets, queues, Hyperdrive | Development set | Independent set |
| SMS | Test sender. Codes must never reach shared logs | Real provider |

- Tests never run against the shared database. SQL suites need empty databases; CI starts its own PostgreSQL.
- Migrations reach the shared database from one controlled step, after approval.
- Preview URLs are access-protected.
- No real personal data anywhere until the legal questions on licensing and cross-border transfer are answered.
