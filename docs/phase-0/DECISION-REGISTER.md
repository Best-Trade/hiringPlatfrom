# Decision Register

Date: 2026-12-06 · Status: **proposal for owner approval.** Phase 1 is **not** started.
Every unresolved decision lists: impact, options, my recommendation, and whether it **blocks implementation** (of Phase 1 unless stated). Evidence labels: **[V]** verified by me in this pass, **[R]** reported, **[U]** unknown.

## 1. Resolved decisions (owner message of 2026-12-06 and earlier)

| ID | Decision | Source | Recorded in |
|---|---|---|---|
| RD-01 | Architecture: Next.js App Router + TypeScript; Fastify + TypeScript as an independent modular monolith (not a Next-only backend); Supabase as managed PostgreSQL only; custom JWT + OTP; Cloudflare; R2; Queues and Cron | Owner, item 1 | `ARCHITECTURE.md`. *Caveat DR-01: the Fastify runtime target.* |
| RD-02 | Prefer adopting the earlier foundation, after an adoption report; nothing restored yet | Owner, item 2 | `FOUNDATION-ADOPTION-REPORT.md` |
| RD-03 | Preserve every security fix of `006`; do not weaken to simplify | Owner, item 3 | `POSTGRES-VALIDATION-PLAN.md` |
| RD-04 | Weekly application quota **5** | Owner, item 4 (C2) | `ACCEPTANCE-CRITERIA-ADDENDUM.md` MA-6 |
| RD-05 | Salary statistic = **median** (min and max separately) | Owner (C3) | addendum X2 |
| RD-06 | Canonical company routes **`/company`** (replaces my `/employer` recommendation) | Owner | addendum; `company-route-check.mjs`: 40 renames, 0 collisions [V] |
| RD-07 | **Multi-apply in Phase 1** | Owner (C9) | addendum §2 |
| RD-08 | Deferred: Talent Pool, Team Settings, Payment Gateway. Phases 2–4 outside the initial release | Owner | `ARCHITECTURE.md` §2 |
| RD-09 | C1 percentage visibility follows the v5 rules page, **subject to explicit owner confirmation** | Owner | DR-04 |
| RD-10 | Draft Trust & Safety is **not** auto-approved; approved and proposed are kept separate | Owner | addendum §5 |
| RD-11 | Until legal review: synthetic data only, no real CVs or personal data, no external production integrations, no production deployments | Owner | `ENVIRONMENT-STRATEGY.md` |
| RD-12 | Local, Preview and Production strictly isolated; do **not** reuse Aladdin's Supabase or Cloudflare; no external resources created | Owner | `ENVIRONMENT-STRATEGY.md` |
| RD-13 | PGlite is not proof; real PostgreSQL validation is required | Owner | `POSTGRES-VALIDATION-PLAN.md` (run, results inside) |
| RD-14 | No claim of compatibility without a test | Owner | `TECHNOLOGY-DECISIONS.md` §5 |

## 2. Unresolved decisions

Summary (details below). "Blocks" = blocks the start of Phase 1 work it names.

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| **DR-01** | API runtime: Fastify cannot run on Cloudflare Workers | Hono on Workers for the HTTP layer (Fastify stays only if you choose a Node host) | **Yes**: API skeleton |
| **DR-02** | Replace the unapplied `006` by 006-core + 007-internships | Yes | **Yes**: migration chain |
| **DR-03** | Is `003` internships in the Phase 1 database? | No (outside initial release) | No |
| **DR-04** | Confirm C1: percentage visible to companies only | Confirm | No (blocks candidate and shortlist UI) |
| **DR-05** | Approve G1–G10, screens 17–24 criteria, `TRUST-SAFETY-SPEC.md` | Approve G1–G7 now, review the rest | No (blocks those UIs) |
| **DR-06** | PostgreSQL target version | 17, with 16 in CI | No (blocks Preview creation) |
| **DR-07** | Next.js adapter: OpenNext or vinext | **Decided 2026-12-08: OpenNext** (owner accepted ADR-0010) | No (closed) |
| **DR-08** | Separate Supabase organization and Cloudflare account | Yes, both | No for local work; **blocks all Preview resources** |
| **DR-09** | Repository location and hosting (GitHub org/repo) | New repo, name and path chosen by you | **Yes** |
| **DR-10** | Legal: licence (U-01) and cross-border transfer (U-02) | Lawyer before any real data | No; **blocks real data and Production** |
| **DR-11** | Staff and admin password hashing and 2FA design | Measure candidates in the spike | No (blocks staff login, Phase 2) |
| **DR-12** | Providers: SMS, AI, payments, email | Choose after legal answer; use interfaces and fakes now | No |
| **DR-13** | Accessibility target | WCAG 2.2 AA as a goal, not a gate in the pilot | No |
| **DR-14** | UI language: Arabic only | Yes | No |
| **DR-15** | Multi-apply API shape, maximum per call, response style | As in addendum §2 | No (blocks that feature) |
| **DR-16** | Values left as [DECIDE] in the addendum (lockout, reversible actions, invitation, ranges) | Accept my proposals when reviewed | No (blocks those features) |
| **DR-17** | Who approves job-title and skill lists (U-09) | Admin team before launch | No |
| **DR-18** | Folder `supabase/` or `database/` | `supabase/` | No |
| **DR-19** | JWT signing: HS256 shared secret or asymmetric | HS256 with `kid` + rotation now; asymmetric if the web app must verify | No (blocks token hardening) |
| **DR-20** | Rotate and remove plain-text credential files on the Desktop (S20) | Do now (owner action) | No (security hygiene) |
| **DR-21** | Meaning of "main fields" vs display preference (C4 vs v5) | Ask which one the 30-day lock applies to | No (blocks that feature) |
| **DR-22** | Data region and backup plan | Decide with the lawyer; check plan features at project creation | No (blocks Production) |

### DR-01 — API runtime on Workers

- **Impact:** decides the HTTP layer, how Queues/Cron/Hyperdrive are used, and whether one deployment unit is possible.
- **Evidence [V]:** Fastify 5.12.8 **does not boot in `workerd`**. Route registration (`find-my-way`, `new Function`) throws `EvalError: Code generation from strings disallowed`; `new Function` works only at module start-up, and Fastify's start-up never progresses there (`ready()` stays pending until the first request, when eval is already blocked). Hono 4 + `pg` + Hyperdrive local mode ran with the same real PostgreSQL: tenant context correct, no-context = 0 rows, BYPASSRLS-free role confirmed, 300 concurrent requests 0 wrong (through a pooler). Bundle: 259 KiB (56 KiB gzip).
- **Options:** **A** Keep Fastify and run it as a Node service (Cloudflare Containers [U: availability and price unverified] or another Node host); Workers only for web, queues, cron. **B** Hono on Workers; keep the module layout, Zod schemas, SQL and tests (the code is 9 files and 7 routes today, so the change is small now and grows with every route). **C** Patch Fastify's router/serialisers for Workers: unsupported, fragile.
- **Recommendation:** **B**, with services and repositories written framework-neutral so A stays possible. It is the only option I proved. It deviates from "Fastify" in your first instruction, so it needs your explicit yes.
- **Blocks:** yes: Phase 1 API skeleton.

### DR-02 — `006` replacement

- **Impact:** the migration chain and the "never edit applied migrations" rule.
- **Options:** (a) keep original 006 and include `003`; (b) replace by 006-core + 007 (same statements, moved); (c) rewrite 006 from scratch.
- **Evidence [V]:** (b) passes every suite on PostgreSQL 16 and Supabase 17; schema dump identical to (a) when `003` is applied; internship constraints gained their first tests.
- **Recommendation:** (b). 006 was never applied anywhere, so replacing it before first application edits no applied migration. The original stays in the bundle.
- **Blocks:** yes: step "apply migrations".

### DR-03 — `003` in the Phase 1 chain

- **Impact:** 11 internship tables for a feature blocked on legal advice.
- **Options:** exclude (Phase 1 chain = `001, 002, 004, 005, 006-core`); include with the feature off.
- **Recommendation:** exclude; `007` + its guard test apply the day `003` is added.
- **Blocks:** no.

### DR-04 — C1

- **Impact:** whether candidates ever see an aggregate percentage; shapes shortlist and candidate screens.
- **Options:** company-only (v5 rules page and C1 text); per-requirement status for the candidate only.
- **Recommendation:** confirm company-only. **Blocks:** no for foundation; yes for those screens.

### DR-05 — Approvals

- **Impact:** G1–G10, screens 17–24, `TRUST-SAFETY-SPEC.md` are "proposed/draft" yet partly implemented in `004`.
- **Options:** approve all; approve selectively; hold.
- **Recommendation:** approve G1–G3 (engineering defaults) and G4–G7 (already invariants) now; review the rest item by item.
- **Blocks:** no.

### DR-06 — PostgreSQL version

- **Evidence [V]:** Supabase images offered 15 and 17 (no 16); the specs say 16. Suites pass on 16.16 and 17.12.
- **Recommendation:** target 17 on Supabase; keep 16 in CI. 15 untested.
- **Blocks:** no (blocks Preview creation).

### DR-07 — Next.js adapter

- **Evidence [V]** (same toy app: Arabic RTL server-rendered page, API route, middleware redirect, 404): **both pass 6/6.** OpenNext 1.20.20 builds in 13 s on Windows, **4.2 MiB / 910 KiB gzip**. vinext 1.4.7 builds in 6 s, ≈ **0.95 MiB / 307 KiB gzip**, needed `vinext init` and the new `cf` CLI; it is labelled experimental [R].
- **Not yet tested:** self-hosted font, server action, service binding to the API, `next/image`, ISR/cache, queue/scheduled exports.
- **Recommendation:** OpenNext as default; re-evaluate vinext when it leaves experimental status. **Blocks:** no.
- **Decision (owner, 2026-12-08):** OpenNext accepted. Evidence on the real app is in ADR-0010 (22 of 22 live on Preview, 918 KiB gzip).

### DR-08 — Account separation

- **Impact:** the only way to make "do not touch Aladdin" structural instead of a promise.
- **Options:** new Supabase organization + new Cloudflare account; new organization with scoped tokens; same account with name prefixes.
- **Recommendation:** new organization and account (plan in `ENVIRONMENT-STRATEGY.md` §9). **Blocks:** all Preview resources.

### DR-09 — Repository

- **Options:** new GitHub repository (private); local only first.
- **Recommendation:** private repository in an organization you own; path chosen by you. **Blocks:** yes: Phase 1 step 1.

### DR-10 — Legal

- **Impact:** a licence may be needed to operate publicly; Law 151/2020 on cross-border transfer affects every provider in the chosen stack.
- **Recommendation:** lawyer review before **any** real data. Until then: synthetic data only (RD-11). **Blocks:** real data and Production.

### DR-11 to DR-22 (short form)

| ID | Impact | Options | Recommendation | Blocks |
|---|---|---|---|---|
| DR-11 | Staff/admin login security and runtime fit | Argon2 (native add-on does not load on Workers [R]), scrypt/PBKDF2 via Web Crypto, WASM Argon2 | Measure on the chosen runtime (spike TD-23) | Staff login |
| DR-12 | Cost, residency, legal | Egyptian vs international SMS; AI vendor; payment gateway | Interfaces + fakes now; choose after DR-10 | Integrations |
| DR-13 | Design system cost | Not required; WCAG 2.2 A; AA | AA as a goal | No |
| DR-14 | i18n complexity | Arabic only; add English later | Arabic only, strings in one catalogue | No |
| DR-15 | API contract | per addendum §2 | adopt | Multi-apply |
| DR-16 | Many small values | accept proposals / specify | accept after review | Features |
| DR-17 | Job publishing | admin approves seeded lists | admin team | Job publishing |
| DR-18 | Tooling | `supabase/` or `database/` | `supabase/` | No |
| DR-19 | Token security | HS256+kid / asymmetric | HS256 + `kid` now | Token hardening |
| DR-20 | Credentials exposure | rotate now / later | rotate now | No |
| DR-21 | C4 semantics | lock on main fields / on display preference | owner clarifies | That feature |
| DR-22 | Residency and recovery | EU region; Middle-East if available; plan with PITR | decide with lawyer | Production |

## 3. Decisions that follow from the proofs of concept

| Finding | Consequence |
|---|---|
| A pooler is mandatory on Workers (161 of 300 failed without one) | Hyperdrive (caching off) or Supavisor/PgBouncer from the first Preview deploy |
| Login role needs `search_path = app, public` (PV-1) | Set at role level in the provisioning script |
| Session-level `set_config` leaks (C7) | Lint rule + test banning `set_config(..., false)` and `SET` without `LOCAL` |
