# Foundation Adoption Report

Date: 2026-12-06 · Status: **report only. Nothing has been restored, copied into a project folder or modified.** Labels: **[V]** I ran or read it myself in this pass, **[R]** reported by an earlier session or document, **[U]** unknown.

**Recommendation: adopt, with conditions** (§7). The earlier work is real, reproducible and consistent with the specs; its gaps are known and small relative to restarting.

## 1. What was inspected

| Item | Evidence |
|---|---|
| Repository | Verified git bundle `docs/artifacts/earlier-session-phase1-foundation.bundle` (14 MB); branch `phase-1/foundation`; cloned cleanly into a scratch folder **[V]**. Its original home `E:/HiringPlatForm SAAS` no longer exists **[V]**. |
| Commits | 3, all by the same author on 2026-12-05, all carrying the attribution line. Full diffs and stats read **[V]**. |
| Execution | I installed with `pnpm@11.29.0 --frozen-lockfile` on **Node 22.21.0** in a throw-away copy (no git history) and ran the backend: `tsc --noEmit` clean, `eslint` clean, **26/26 API tests pass**, **6/6 SQL suite wrappers pass (121 hardening checks)** **[V]**. Those run on PGlite; the real-PostgreSQL results are in `POSTGRES-VALIDATION-PLAN.md`. |
| Migrations | `001–005` are **byte-identical to the archive** (SHA-256 compared for all five) **[V]**. |

## 2. The three commits, exactly

| Commit | Message | Size | What it changes |
|---|---|---|---|
| `48901ab` | Import specifications and document the architecture | 181 files, +20,809 / −0 | Imports the spec archive (137 files under `docs/product/source`, screens, OpenAPI ×4, SQL, tests), the **9-file Fastify backend** (`app.ts`, `auth/jwt.ts`, `auth/otp.ts`, `db/pg.ts`, `db/session.ts`, `errors.ts`, `main.ts`, `routes/auth.ts`, `routes/index.ts`) with **26 tests**, renames migrations to timestamps (content unchanged), points the test helper at them, and adds `docs/audit/PHASE-0-AUDIT.md` + 5 architecture docs. |
| `a7ebd3a` | Close access-control gaps in migration 006 | 5 files, +951 / −23 | Adds `20261205000006_security_hardening.sql` (439 lines) and `security_hardening_test.sql` (462 lines, **121 checks**), updates the helper and two docs. States: "Tested on PGlite only; not applied to any database." |
| `c99f735` | Set up the monorepo foundation | 22 files, +2,118 / −16 | pnpm workspace + Turborepo, shared `packages/config` (strict TS with `noUncheckedIndexedAccess`, ESLint), Prettier, Node 22 / pnpm 11 pins, `suites.test.ts` that runs the SQL suites from inside the repo, README and CONTRIBUTING. No backend source change. |

Nothing in the history deletes or edits an original migration, and the commit messages describe the diffs accurately **[V]**.

## 3. Compatibility with the current specifications and decisions

| Requirement | State in the foundation | Verdict |
|---|---|---|
| Next.js + Fastify, independent modular monolith | Fastify 5 backend exists; no web app | Compatible; web is new work |
| Supabase as PostgreSQL only, custom OTP + JWT + refresh rotation | `routes/auth.ts`, `otp.ts`, `jwt.ts` implement it; `005` holds the DB side. B1–B15 tests cover OTP, lockout, rotation reuse = session revoked, logout | **Compatible** |
| Per-request contract (verify → derive → BEGIN → `SET LOCAL` → operate → COMMIT/ROLLBACK, fail closed) | `withSession` does it with one `set_config(...,true)` call inside `db.transaction`; A10 tests no leak | **Compatible, and now proven on real PostgreSQL** (context checks C1–C8, PgBouncer 2,000 clients) |
| No privileged connection for ordinary requests | `createPgDb` takes one connection string; nothing enforces *which* role it is | **Gap:** add a startup check that refuses `BYPASSRLS`/superuser/`CREATE` rights (test S5 as code) |
| Staff role from the database each request | Done per route with `app.current_staff_role()` | Compatible; move into a shared guard |
| Admin active-account check | Missing (`actor_kind='admin'` comes from the token) | **Gap** (SECURITY-ARCHITECTURE §3) |
| JWT hardening (S11, S17) | `jwtVerify(token, secret, {algorithms:['HS256']})`, no required `exp`/`iss`/`aud`, no `kid` | **Gap**, tests first |
| **Canonical company routes `/company`** (owner decision) | `routes/index.ts` serves `/employer/subscription`; architecture doc O-02 recommends `/employer` | **Must change** (rename + doc). In the specs: 40 `/employer` operations, 29 `/company`, **0 path+method collisions after renaming** (`docs/validation/company-route-check.mjs`) **[V]** |
| **Quota 5** | Test A5 asserts "10 per week"; the database default is 10 (D-01) | **Must change** via a new migration + test update |
| **Median salary** | not in the backend; DB function uses p10/p90 | New migration (D-03) |
| Multi-apply, absence flow, C4 fields | Not present | New work, criteria in `ACCEPTANCE-CRITERIA-ADDENDUM.md` |
| Node/pnpm | Pins Node ≥22.13, pnpm 11.29.0 | Works on this machine's Node 22.21 **[V]**; the machine default Node is 20.19.6, so a version manager step is required |
| Cloudflare Workers | `pg.Pool({max:10})` module-level pool; `main.ts` uses Node `listen` | Needs the runtime change below. **Fastify cannot run on Workers unmodified** (§5 of `TECHNOLOGY-DECISIONS.md`) |
| Migration `006` | Depends on `003` (internships) | **Separable**: split into 006-core and 007 (see POSTGRES-VALIDATION-PLAN §2) |
| Dependency currency | `zod ^3.23`, `jose ^5.9`, TypeScript 5.9; latest are zod 4.6.7, jose 6.3.0 | Acceptable now; upgrade as separate changes |

## 4. Incomplete, lost, or unverified

| Component | State |
|---|---|
| Cloudflare Worker entry (`hiring-api`, `wrangler.jsonc`), BYPASSRLS-refusal check, request-ID logging, tests W1–W6 and A15 | **Lost.** Only the earlier session's *logs* survive; the code was never committed and is not on this machine **[V]**. Those log claims stay **[R]**; I did **not** assume them. Rebuilt in the Phase 1 proof of concept. |
| `apps/web` (17 tests reported) | **Lost** the same way. Not needed to start; rebuilt from the v5 screens. |
| 7 of 164 operations implemented | `POST /auth/otp/request`, `/auth/otp/verify`, `/auth/refresh`, `/auth/logout`, `GET /plans`, `GET /me/application-quota`, `GET /employer/subscription` **[V]**. |
| Logging | `logger:false`; no redaction, no request IDs |
| `ConsoleSmsSender` | refused only when `NODE_ENV=production`; Preview must refuse it too |
| OpenAPI | never run through a validator; no contract test |
| `006` | unit-tested only on PGlite by its author; now **121/121 on real PostgreSQL 16 and 17** [V]. It has **no test** for the 12 internship foreign keys (added in my `007` test) and `dept_scope` policies do not cover internship tables |
| Lint rule against string-built SQL, forbidden-SQL migration check, hash check of `001–005` | Not present |

## 5. What "adopt" would restore, and what it would not

**Would restore (from the bundle, history preserved):** the repository skeleton, specs copy, 9-file backend and its tests, migrations `001–006` with tests, pnpm/Turborepo config, architecture docs.
**Would not restore:** anything lost in §4; anything from the earlier session's `docs/` that conflicts with the current `docs/` (e.g. the older audit stays under its own path and does not overwrite `PROJECT-AUDIT.md`).
**Would change on day one, each in its own commit with tests first:** `/employer` → `/company`; quota 10 → 5 (new migration + test update); replace unapplied 006 by 006-core + internship 007; add role-safety check; add `search_path` role setting; JWT claims.

## 6. Risks of adopting vs restarting

| | Adopt | Restart |
|---|---|---|
| Time to a verified base | Immediate: it already passes 26 API tests and 121 DB checks | Rebuild the same work and lose the 3-commit history |
| Security | Fixes S1–S16 are preserved and re-proven on real PostgreSQL | Would have to be re-derived |
| Risk | Inherits the earlier author's structure (routes/SQL mixed) | New structure, new bugs |
| Spec drift | Small, listed in §3 | Same drift, less documented |

## 7. Recommendation and conditions

**Adopt**, subject to these conditions, all independent of external resources:

1. Create the repository from the bundle at a path you choose; keep the earlier branch untouched and work on a new branch.
2. Do **not** apply the earlier 006 as is. Replace it, before anything is applied, by **006-core** plus **007-internships** from `docs/validation/proposed-migrations/`, with the new tests; the original stays in git history. (006 has never been applied anywhere, so this does not edit an applied migration. Needs your explicit yes: DR-02.)
3. The first Phase 1 commit is the hash check proving `001–005` equal the archive.
4. `/company` rename, quota 5 and the other canonical values are applied as separate, tested commits.
5. The lost Worker/web pieces are rebuilt from the proof-of-concept results, never from the old logs.
6. Fastify stays the framework **for the Node deployment target**; whether the API runs on Workers is decision DR-01 (it cannot run Fastify there, §5 of `TECHNOLOGY-DECISIONS.md`).

## 8. Exact restore procedure (not executed)

```powershell
nvm use 22.21.0
git clone --branch phase-1/foundation "E:\Platform-Plan\docs\artifacts\earlier-session-phase1-foundation.bundle" <your path>
cd <your path>; git remote remove origin; git checkout -b phase-1/adopt-foundation
corepack pnpm@11.29.0 install --frozen-lockfile
corepack pnpm@11.29.0 --filter recruit-server run typecheck   # then lint, test, test:db
```
