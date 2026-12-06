# ADR-0011: Testing: real PostgreSQL is authoritative; PGlite for speed

Status: **Accepted, implemented** · 2026-12-06 · TD-16 (tools), TD-17 (owner: "PGlite is not proof"), TD-18 (versions, Proposed)

## Context

The access rules are in the database. PGlite 0.6.1 is a WebAssembly PostgreSQL build, not PostgreSQL; a green result on it proves nothing about the real server.

## Decision

- **SQL suites** (`supabase/tests/*.sql`, including the role audit) run on **real PostgreSQL 17 and 16** in CI, and on Supabase's image locally. Migrations are applied by the same chain as production. Migrations 001–005 are frozen by hash.
- **API tests** (`apps/api/test`, Vitest) use PGlite for speed and run the real application code. They are a quick local check, **not** the authority on isolation.
- **Browser tests** use Playwright at 360 px.
- **Static checks**: `tsc` strict, ESLint (including the SQL-string rules), Prettier, a SQL safety scan and a secret scan, all inside `pnpm check`.
- The CI jobs: Check, SQL suites on 17, SQL suites on 16, Browser smoke test. All green at `b57b5da`.

## Evidence

- **[V]** All seven earlier SQL suites and the role audit pass on PostgreSQL 16.16 and on Supabase's 17.12 image, and on the Preview database (`hiringplatform-dev`).
- **Partly open:** TD-18 (target 17, matrix 16 + 17) awaits the owner's confirmation (DR-06). A pool-of-size-1 test of context leakage does not exist yet (ADR-0004).

## Consequences

A change to a policy or a grant needs a SQL test, not only an API test. CI is slower for the real servers; that is accepted.

## Exit

Drop PostgreSQL 16 from the matrix when the owner confirms 17 only (DR-06).
