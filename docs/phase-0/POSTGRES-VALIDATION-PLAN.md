# PostgreSQL Validation Plan and Results

Date: 2026-12-06 · Status: **strategy approved-for-review; local results below are real. Nothing was applied to any external database.**
Labels: **[V]** I ran it in this pass and the output is saved under `docs/validation/results/`. **[U]** not tested.

PGlite is not accepted as proof. Everything marked [V] below ran on real PostgreSQL servers in local Docker containers (`postgres:16`, 16.16; `supabase/postgres:17.12.0.006`, 17.12), connecting over TCP as real login roles.

## 1. What was run and what happened

### 1.1 The existing SQL suites, per engine, each suite on its own empty database

| Engine | Migration chain | Result |
|---|---|---|
| PostgreSQL **16.16** | original `001–005` | **[V]** all suites pass, counts equal to `TECH-SPEC`: T 11 · P+S 21 · H 45 · I 39 (internships) · growth 57 |
| PostgreSQL **16.16** | original `001–005` + original `006` (which needs `003`) | **[V]** all pass, plus `security_hardening` **121** |
| PostgreSQL **16.16** | Phase 1 chain: `001, 002, 004, 005, 006-core` (no `003`) | **[V]** all pass; hardening **121** |
| PostgreSQL **16.16** | full chain: `001–005, 006-core, 007-internships` | **[V]** all pass, including internships 39 and the new `007` test (8 checks) |
| **Supabase** Postgres **17.12** (`supabase/postgres:17.12.0.006`) | Phase 1 chain, migrations applied as Supabase's own **non-superuser `postgres`** role | **[V]** growth 57 · isolation 11 · post_hire 45 · privacy 21 · hardening 121: **all pass** |
| **Supabase** Postgres **17.12** | full chain | **[V]** the same plus internships 39: **all pass** |

Why the Supabase image matters: its `postgres` role is **not a superuser** (`rolsuper=f`, `createrole=t`, `bypassrls=t`), which is the role Supabase migrations run as. Every migration applied cleanly under it.

### 1.2 Vulnerability probes as a real login role

Script `docs/validation/pg16-probes.mjs`: connects over TCP as `app_api` (a **login** role, member of `app_user`), with a pool of size 1 and a context set per request exactly as the API does (`BEGIN`, one `set_config(...,true)` call), each attack followed by `ROLLBACK`.

| Probe set | Original schema `001–005` (no 006) | Hardened chain (006-core) | Hardened chain on Supabase 17.12 |
|---|---|---|---|
| 16 attacks: S1 phone rewrite, S2 delete applicant, S13 delete profile facts, S6 phone read before shortlist, S5 self-shortlist, S7 self-promotion, S3 insert `senior_admin`, S4 cross-company requirement, S16 company-created application, S8 audit forgery, S9 cross-company notifications, S14 dept-manager scope, X1/X2 cross-tenant read/write, X3 no context, X4 forged admin | **11 succeed, 5 blocked** [V] (S16 is blocked only by the consent rule; X1–X4 by the original RLS) | **0 succeed, 16 blocked** [V] | **0 succeed, 16 blocked** [V] |

Note S4: the original schema **lets company B attach a requirement to company A's job**; 006's composite foreign key stops it. (S4 was "reported, not probed" in the first audit; it is now reproduced.)

### 1.3 Transaction-level context and connection handling (all [V], identical on the three engines)

| # | Check | Result |
|---|---|---|
| C1 | Context inside the transaction scopes rows to one company | pass |
| C2 | The next request reuses the **same backend connection** (pool size 1; same `pg_backend_pid`) | pass |
| C3 | After `ROLLBACK` the context variable is empty on reuse | pass |
| C4 | A reused connection without context sees **0 rows** (fail closed) | pass |
| C5 | Context does not survive an errored transaction | pass |
| C6 | `set_config(...,true)` **without** `BEGIN` is discarded immediately (fails closed) | pass |
| C7 | **Negative control:** session-level `set_config(...,false)` **does leak** to the next request | confirmed, so session-level settings must be banned (lint rule + test) |
| C8 | 400 concurrent requests, pool of 4, alternating companies | **0 wrong views** |
| PgBouncer 1.26.1, `pool_mode=transaction`, 10 server connections | 2,000 client connections, alternating companies, 20% of requests deliberately sent **without** context | **0 wrong tenant views, 0 context leaks, 0 errors** (9.9 s) |
| `workerd` (wrangler 4.171 local) → pg → Postgres, 300 concurrent requests | direct: **161 failed with `too many clients`** (no pooling; each Worker request opens its own connection); through PgBouncer: **0 failed, 0 wrong** (two runs) | A pooler is **mandatory** on Workers: Hyperdrive or Supavisor/PgBouncer |

### 1.4 Catalog audit (all [V]; same queries on every engine)

| Check | Original | Hardened |
|---|---|---|
| A1 functions in `app` executable by `PUBLIC` | none | none |
| A2 `SECURITY DEFINER` functions without `search_path` ending in `pg_temp` | none | none (63 definer functions) |
| A3 tables without `ENABLE`+`FORCE` RLS | 11 | **6, all read-only reference tables** (`plans`, `skills`, `job_titles`, `category_settings`, `platform_settings`, `consent_texts`): `app_user` holds `SELECT` only |
| A4 tables where `app_user` can write but RLS is off | 5 (`admin_users`, `admin_actions`, `campaigns`, `referral_codes`, `notifications`) | **none** |
| A5 tables with RLS and **no** policy (closed by design) | `auth_refresh_tokens`, `otp_challenges` | same |
| A6 `app_user`/`app_api`/`app_jobs` with superuser, `BYPASSRLS`, `CREATEROLE`, `CREATEDB` | none | none |
| A7 `app_jobs` holds any table privilege | none | none |
| A8 `app_user` can `CREATE` in `public` or `app` | no | no |
| A9 `app_user` can read `candidates.phone_e164` / `email` | **yes** (S6) | **no** |
| A10 definer functions owned by a role that cannot bypass RLS | none | none |
| A11 `app_user` can `UPDATE`/`DELETE`/`TRUNCATE` `audit_log` | no | no |
| Supabase Data API roles (`anon`, `authenticated`, `service_role`, `authenticator`) | n/a | **no `USAGE` on schema `app`; 0 tables, 0 functions reachable** [V on the 17.12 image] |

### 1.5 Findings from the real runs (new information)

| ID | Finding | Action |
|---|---|---|
| **PV-1** | Trigger functions that are not `SECURITY DEFINER` use **unqualified table names** (e.g. `enforce_max_must` reads `job_requirements`). With the default `search_path` of a login role (`"$user", public`) every insert into `job_requirements` **fails** (`relation "job_requirements" does not exist`); PGlite hid this. | The login role must have `ALTER ROLE app_api SET search_path = app, public` (role-level, not a startup option, so it survives Hyperdrive and poolers). Add a Phase 1 test: connect as `app_api`, insert a requirement. Safe because the role cannot create objects in either schema. |
| **PV-2** | Six reference tables have RLS off. Safe today (select-only), but the rule "every table in `app` has RLS forced" is not literally true. | Phase 2 migration: `ENABLE`+`FORCE` with a `SELECT USING (true)` policy, or record the exception in the audit test (A3 becomes an allow-list assertion). Not blocking. |
| **PV-3** | `staff_team_guard` accepts `current_user = table owner`. On Supabase the owner is `postgres`; maintenance done as `supabase_admin` gets `owner_only` (fail closed). | Document: seed and maintenance run as the migration owner role. No weakening needed. |
| **PV-4** | The suites' `SET ROLE tester` fails when the migration role is not a superuser (Supabase). | Harness change only: `run-pg-suites.sh` takes `MIG_USER`, `TEST_USER`, `PRE_SQL`; it is documented in the script. The schema is unaffected. |
| **PV-5** | Supabase images offer PostgreSQL **15 and 17** (tags seen: `15.20.0.006`, `17.12.0.006`); I found no 16. The specs name 16. | Target **17** for Supabase, keep **16** in CI as the specs' version. PostgreSQL 15 was **not** tested (see §3). |

## 2. Separating 006 from the Internships schema (decision evidence)

`docs/validation/make-006-split.mjs` moves, without retyping, exactly **4 `UNIQUE (id, company_id)` constraints and 12 composite foreign keys** (of 48) that touch the four internship tables into `007_internships_same_company.sql`. Nothing else changes. Proof [V]:

- All suites pass on three chains (original, split-full, Phase 1) on PostgreSQL 16.16 and on Supabase 17.12.
- `pg_dump --schema-only` of "original 006 after 003" and "split core + 007 after 003" are **identical** apart from the random `\restrict` token.
- `003` is applied byte-identical in every chain.
- New test `docs/validation/internships_same_company_test.sql`: 4 UNIQUE keys, exactly 12 same-company FKs, each including `company_id`, 3 cross-company inserts rejected, a same-company positive control, and a **guard** that fails if the internship tables exist without the constraints. **Negative control:** the same test fails on a chain where `007` is omitted.
- Gap found: the original 006 had **no test** for the internship constraints, and its `dept_scope` policies do not cover internship tables. Both are now tracked (§4).

Conclusion: the security migration separates cleanly; no security guarantee is removed. Rule: **`003` never runs without `007`**; the guard test enforces it.

## 3. Not tested (stated plainly)

| # | Untested item | Why | Where it gets tested |
|---|---|---|---|
| U1 | A real hosted Supabase project (Supavisor, SSL/SCRAM, region latency, `pg_hba`, role creation by the dashboard) | No external resources may be created; Aladdin's must not be used | Preview project, Phase 1 step 7 |
| U2 | Supavisor **transaction mode with prepared statements** | PgBouncer was used as a stand-in; behaviour differs | Preview project; keep `pg` without named prepared statements |
| U3 | **Real Cloudflare Hyperdrive** (pooling, caching off, ids) | Only the local-connection mode was run | Preview |
| U4 | PostgreSQL **15** (an available Supabase tag) | The disk filled up and Docker stopped before the image could start | CI matrix |
| U5 | Community PostgreSQL **17** (`postgres:17`), 18 | Supabase 17.12 image was used instead | CI matrix |
| U6 | API-level tests (`T-API-1`, expired token, role change, quota) against real PostgreSQL | The 26 existing API tests ran on PGlite (pass, Node 22) | Phase 1 criterion 2 |
| U7 | RLS performance (`EXPLAIN`), index adequacy, lock/deadlock behaviour under write load | Not part of this pass | Phase 2 |
| U8 | Backup, point-in-time restore, `pg_dump`/restore drill | No hosted plan to test | Before Production |
| U9 | `ALTER DEFAULT PRIVILEGES` effect on functions added by later migrations | Needs a later migration | Every migration PR (A1 runs in CI) |
| U10 | Behavioural internship-isolation through **RLS** as `app_user` (the new test checks constraints as owner) | Internships are outside Phase 1 | Phase 4 |

## 4. CI strategy (Phase 1, to be built after approval)

1. **Matrix:** PostgreSQL 16 and 17 (service containers) + one job on `supabase/postgres:17.x` (migrations as non-superuser). Add 15 if the owner wants it.
2. **Each suite on an empty database**, migrations in order, `ON_ERROR_STOP=1`. Runner: `docs/validation/run-pg-suites.sh` becomes `scripts/run-sql-suites.sh`.
3. **Gates, in this order:** (a) migration hashes: `001–005` equal the archive; (b) forbidden-SQL scan; (c) suites; (d) **catalog audit** = the A1–A11 queries as assertions (A3 against an allow-list); (e) **role probes** as a real login role (the 16 attacks must all be blocked); (f) context tests C1–C8 with pool size 1 and a pooler; (g) `007` constraint test and guard.
4. **Environment marker** (`app.environment_marker`) required before any suite or migration runs (see `ENVIRONMENT-STRATEGY.md`).
5. **Negative controls stay in CI**: the probes also run on the original schema in a nightly job and must still show the known vulnerabilities (proves the probes still have teeth).
6. **Roles for every environment:** `app_api` login role, member of `app_user`; `search_path = app, public`; no `BYPASSRLS`; migration owner separate and never used by the API.

## 5. Reproduce

```bash
docker run -d --name hiring-pg16 -e POSTGRES_PASSWORD=local-only -p 54316:5432 postgres:16
bash docs/validation/run-pg-suites.sh hiring-pg16 <migrations_dir> <tests_dir>
node docs/validation/pg16-probes.mjs <db>          # needs `npm i pg`; DB built from a chain first
# Supabase flavour: MIG_USER=postgres TEST_USER=postgres PRE_USER=supabase_admin PRE_SQL="...tester/jobtester roles..."
```

Saved outputs: `docs/validation/results/probes_orig.txt`, `probes_hard.txt`, `probes_hard_supabase17.txt`.
