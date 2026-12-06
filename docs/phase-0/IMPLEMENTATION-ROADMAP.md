# Implementation Roadmap

Date: 2026-12-06 · Status: **proposal; Phase 1 starts only after owner approval.** Labels: **[V]** verified, **[R]** reported, **[U]** unknown.

Principles: small phases; each ends with checks that were **run and reported**, then owner approval; no screen is built before its API operation passes its tests (HANDOFF §13); company isolation, consent and audit are never deferred.

The project's own 12-week schedule (`TEAM-SCHEDULE-COST.md`) is a suggestion that predates decisions C1–C9 (it defers multi-apply); I give **no time estimates**.

## 0. Decisions needed before Phase 1 (blocking)

| # | Decision | My recommendation |
|---|---|---|
| 1 | **Where does the repository live?** Its earlier home `E:\HiringPlatForm SAAS` no longer exists. | Create it from the saved bundle at a path you choose; commands below use `E:\hiring-platform`. |
| 2 | Adopt the earlier foundation (3 commits, migration `006`, pnpm/Turborepo, backend) or restart? | **Adopt.** I reproduced its SQL results and its security fixes. Its lost Worker/web code is rebuilt in the spikes. |
| 3 | Is `003` internships in the Phase 1 database chain (D-10)? | Include it, feature switched off, because `006` depends on it and keeping history linear is simpler. Needs your explicit yes, since the docs say otherwise. |
| 4 | Create **Supabase Preview** and **Cloudflare Preview** resources, in a **separate Supabase organization** (S21)? | Yes, separate org; synthetic data only (U-02). |
| 5 | Approve `TRUST-SAFETY-SPEC.md`, screens 17–24 criteria, G1–G10 (U-04, U-05)? | Approve or amend; they gate Phase 3 and 4. |
| 6 | Confirm C1: percentage visible to companies only (U-03). | Confirm. |
| 7 | `/employer` vs `/company` route naming (D-09). | `/employer`. |
| 8 | Rotate and remove the plain-text credential files on the Desktop (S20). | Do this now; independent of the project. |

## 1. Roadmap

### Phase 0 — Discovery (this document set). **Done, awaiting approval.**

### Phase 1 — Foundation and infrastructure

Goals, per the brief §7: repository and workspace; strict TypeScript; Next.js and Fastify skeletons; lint and format; env validation; shared contracts; DB connectivity; Supabase Preview; Cloudflare proof of concept; GitHub Actions; automated tests; health endpoints; local-development doc.

Order inside the phase:

1. Toolchain and repo from the bundle; `pnpm check` green on Node 22.
2. **The existing SQL suites on real PostgreSQL** (17 and 16) in CI. If anything fails, **that is the first task** (HANDOFF §13).
3. Environment schema (Zod) and typed config for both apps; health endpoints (`/health/live`, `/health/ready` that does a `SELECT 1` through the app role).
4. API refactor into the module layout (behaviour-preserving, the existing 26 tests stay green); structured logging with redaction and request IDs; `/v1` prefix; token `exp/iss/aud/kid` (S11, S17) **with failing tests first**.
5. `packages/contracts` and the OpenAPI contract test; OpenAPI lint/validate step (never run so far).
6. Spike S-B (API on Workers), then S-A (Next.js adapter): definitions in `TECHNOLOGY-DECISIONS.md` §3.
7. Supabase Preview project: roles, `app_api` login role, Data API off, migrations 001–006 applied by CI, environment marker, role-attribute and grant checks (S19).
8. GitHub Actions: lint, typecheck, unit, SQL suites, API integration, contract, Playwright smoke at 360 px; forbidden-SQL check; secret scan.
9. Local-development doc and ADRs.

**Phase 1 acceptance criteria** (every item must be demonstrably true):

1. A clean clone installs with `pnpm install --frozen-lockfile` on Node 22 and `pnpm check` passes.
2. All SQL suites (T, P, S, H, I, growth, hardening) pass on **real PostgreSQL 17**, each on an empty database, in CI; results for 16 reported.
3. Migrations 001–005 are proven byte-identical to the archive by CI (hash check); no existing migration has been modified.
4. The API refuses every request without a valid token (`exp`, `iss`, `aud` required), ignores identity fields in body/query/headers (test T-API-1), and returns zero rows without context.
5. A request never leaks `SET LOCAL` context to the next one, tested with a pool of size 1.
6. The app role has no `BYPASSRLS`, is not superuser and cannot create objects in `public` or `app`, checked **on the Supabase Preview database**.
7. Supabase Data API returns nothing for schema `app`; the anon key reads no table.
8. API and web each deploy to Cloudflare **Preview** by CI; health endpoints answer; Hyperdrive caching is off and checked in CI.
9. The adapter decision (vinext or OpenNext) and the API runtime decision (Fastify or Hono) are recorded as ADRs **with the evidence for each criterion**.
10. Env validation fails the build/start on a missing or malformed variable; no secret is in git (scan) or in a browser bundle (scan).
11. Production environment does not exist yet or is untouched; Preview cannot reach Production data (separate org, separate secrets, marker check).
12. Structured logs redact phones, emails, OTPs and tokens (test); `ConsoleSmsSender` is refused outside local.
13. Playwright smoke test passes at 360 px viewport in Arabic RTL with a self-hosted font.
14. `docs/LOCAL-DEVELOPMENT.md` lets a new developer run everything; ADRs exist for TD-04…TD-12.

### Phase 2 — Database and authentication

New migration `007` (new migrations only, never edit applied ones): quota 5 (D-01), median salary (D-03), candidate fields C4 (D-04), experience and threshold columns and requirement `origin`/`is_uncertain` (C6, C7), salary exception state (C8), apology and absence records (C5), multi-apply idempotency (C9), consent text and policy version per application, `environment_marker`, staff credential tables, and an admin active-account check. Each with tests first.
Then: candidate OTP in production shape (real SMS interface), staff login, admin login with TOTP, refresh rotation, lockout, tenant-isolation, permission, consent and audit-immutability tests. **Do not proceed if any critical security test fails.**

### Phase 3 — Core backend (pilot operations)

In the order of HANDOFF §13: jobs (social-media template, admin review, salary and requirement rules) → apply (OTP → consent → questions → send) with quota → multi-apply → applicants, evidence shortlist, candidate profile with cross-company API tests → interview by SMS link with apology and absence → manual subscriptions, verification, reporting and auto-hide → scheduled jobs. Close the 29 operations that have no acceptance criteria (`PROJECT-AUDIT.md` §8) before building each one.

### Phase 4 — Frontend

Pilot screens from the v5 references, with all four states, Arabic RTL, 360 px, accessibility target decided (U-06). Candidate screens are tested to contain no match percentage.

### Phase 5 — Integrations

Behind interfaces: SMS, CV extraction and AI matching (tested first on ~50 real CVs, **only with legal clearance**), file storage, notifications, background queues. Payment gateway only after the pilot starts and the invoice/tax questions are answered.

### Phase 6 — QA and production readiness

Full suites, security tests, E2E, mobile and accessibility checks, performance, dependency review, production configuration review, restore drill, penetration test before public launch, deployment verification. Production is created in this phase, with protected deployment.

### After the pilot

Talent pool, settings and team, advanced dashboard, salary and skills statistics UI, WhatsApp, payment gateway, then phases 2–4 of the product (voice interview, First 90 Days, internships), each only after its own approval; internships need a lawyer first.

## 2. Exact commands to begin Phase 1

Run only after the blocking decisions above. All are PowerShell on this machine. I verified the facts marked **[V]**; the rest are untested by me.

```powershell
# 1. Toolchain. Node 22.21.0 is installed under nvm but not active **[V]**
nvm use 22.21.0
node -v                                   # must start with v22
corepack enable
corepack prepare pnpm@11.29.0 --activate
pnpm -v                                   # 11.29.0

# 2. Create the repository from the saved history (location = your decision #1). Clone from the bundle works **[V]**
git clone --branch phase-1/foundation "E:\Platform-Plan\docs\artifacts\earlier-session-phase1-foundation.bundle" E:\hiring-platform
cd E:\hiring-platform
git remote remove origin                  # it points at the bundle file
git checkout -b phase-1/foundation-2      # keep the earlier branch untouched

# 3. Install and run the existing checks (PGlite-based; a quick check, not proof)
pnpm install --frozen-lockfile
pnpm check

# 4. Real PostgreSQL. Docker Desktop is installed but its engine is NOT running **[V]**: start it first.
docker run -d --name hiring-pg17 -e POSTGRES_PASSWORD=local-only -p 54317:5432 postgres:17
# one empty database per suite (suites create their own data and need an empty DB)
$suites = Get-ChildItem supabase\tests\*.sql
foreach ($s in $suites) {
  docker exec hiring-pg17 psql -U postgres -c "DROP DATABASE IF EXISTS suite" -c "CREATE DATABASE suite"
  foreach ($m in Get-ChildItem supabase\migrations\*.sql | Sort-Object Name) {
    Get-Content -Raw $m.FullName | docker exec -i hiring-pg17 psql -U postgres -d suite -v ON_ERROR_STOP=1 -q
  }
  Get-Content -Raw $s.FullName | docker exec -i hiring-pg17 psql -U postgres -d suite -v ON_ERROR_STOP=1
}
# (no local psql client is installed **[V]**; this is why the commands go through the container.)
# Repeat with postgres:16. This loop becomes scripts/run-sql-suites.ps1 and a CI job.
```

Anything that creates external resources (Supabase Preview, Cloudflare Preview, GitHub repository, Hyperdrive, R2, Queues) is **not** in this list. Those commands are issued only after your approval, and I will list each one before running it.

## 3. Risks and mitigations

| Risk | Mitigation | Owner of the check |
|---|---|---|
| SQL never ran on real PostgreSQL/Supabase | Step 2 and Preview checks are gating | Phase 1 criteria 2, 6, 7 |
| Fastify unsupported on Workers | Spike S-B; Hono fallback; decision ADR | Phase 1 criterion 9 |
| vinext experimental | Spike S-A with 7 criteria; OpenNext fallback | Phase 1 criterion 9 |
| Legal: licence and cross-border transfer | Synthetic data only; no real SMS/AI data until the lawyer answers; provider and country recorded per purpose | Owner |
| Lost earlier Worker/web code | Rebuilt inside the spikes; the bundle preserves what was committed | Phase 1 |
| Shared accounts with live systems | Separate organization, scoped tokens, name prefixes, environment marker | Phase 1 criterion 11 |
| Plain-text credentials on the Desktop | Rotate and delete | Owner, now |
| Spec drift (G-rules, trust spec unapproved) | Approvals in decisions 5 and 6; conflicts D-01…D-21 resolved by migration `007` and doc edits | Phase 2 |
| Decisions made on assumption (C1) | Owner confirmation recorded as an ADR | Owner |
| Tooling churn (TS 7, pnpm 12, Vitest 5) | Exact pins; upgrades as separate changes | Phase 1 |
| AI cost per applicant unknown | Cost model filled from real samples before pricing is final | Owner, Phase 5 |
