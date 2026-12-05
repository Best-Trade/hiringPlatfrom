# Phase 0 Audit: Recruitment and Talent Management Platform

Date: 5 December 2026. Status: awaiting owner approval before Phase 1.

## Summary

- **The database is the strongest asset.** 68 tables, 5 migrations and 5 SQL suites. All suites pass on in-memory Postgres.
- **The backend is a small, sound base.** 7 routes of 164 specified operations. Typecheck passes, 26/26 tests pass. There is no frontend code.
- **The passing tests miss real access-control gaps.** Probes showed a company can change an applicant's login phone number or delete the applicant at database level (section 7).
- **Legal data residency conflicts with the approved hosting stack.** The project's own legal checklist advises no transfer of personal data outside Egypt before a lawyer answers.
- **Vinext is in beta** according to Cloudflare. It is usable for a foundation, but needs a proof spike with an exit criterion.
- **The workspace is empty and the extracted spec folder is incomplete.** The complete material is only in `E:\Platform-Plan.zip`.

---

## 1. Repository audit report

### 1.1 Where the material is

| Location | State |
|---|---|
| `e:\HiringPlatForm SAAS` | Empty before this report. No git repository. |
| `E:\Platform-Plan\Platform-Plan\` | **Partial.** No `server/src`, no `server/test`, no phase 2, 3 or 4 folders. |
| `E:\Platform-Plan.zip` | Complete copy. This audit used it. Files present in both are identical. |
| `E:\Platform-Plan\*.pdf` | 4 design PDFs, version 5 being the newest. |
| `E:\Talent Project`, `E:\aladin` | Other applications. Not treated as sources. |

### 1.2 What was executed

All runs used a temporary copy. No remote system was contacted for the project and no original was modified.

| Check | Result |
|---|---|
| Backend `tsc --noEmit` | Pass |
| Backend tests (`api`, `auth`) | 26/26 pass |
| Isolation and rules | 11 PASS lines |
| Privacy | 22 PASS lines |
| Post-hire | 46 PASS lines |
| Internships | 40 PASS lines |
| Growth and trust | 57 PASS lines |
| Full chain `schema, 002, 003, 004, 005` plus every suite | All pass |
| Each migration inside a transaction | All apply |
| `003` applied late (after `005`) | Applies |

**Limits of this verification.** The engine was PGlite 0.6.1, which reports PostgreSQL 19.0. The documents say PostgreSQL 16, and Supabase runs its own versions. Nothing has been run on a real server or on Supabase. Dependencies came from the archive's bundled `node_modules`, not from a clean install.

### 1.3 Missing items

| Missing | Impact |
|---|---|
| `SCREENS.md` (screen to table to operation map, cited by the tech spec) | No official traceability |
| `1-Core/screens/index.html` | Minor |
| Master Product Blueprint v1.6, named as "the only reference" | Rules cannot be traced to their origin |
| Frontend code, design tokens, component library | Build from HTML and PNG mock-ups |
| Staff and admin login (email, password, 2FA) | Blocks company and admin work |
| SMS, AI, file storage and payment integrations | Providers not chosen |
| Scheduled job runners, webhooks, uploads | Functions partly exist in SQL, nothing calls them |
| CI, linting, formatting, Playwright, git history | To be created |
| Legal consent texts | Blocks real users |
| Approved job title and skill lists (seeded as `approved=false`) | Blocks real job publishing quality |

Numbering is not a gap: `schema.sql` is effectively migration 001, and `003` lives in the internships folder.

### 1.4 Inconsistencies

| Topic | Conflict | Proposed reading |
|---|---|---|
| Weekly application limit | Decided: 5. Database, tests: 10 | 5, via a new migration and updated assertions |
| Salary statistic | Decided: median. Database: p10/p90 | Median |
| Candidate fields | 3 Dec: display preference only. 5 Dec: 2 fields, 30-day change, 14-day exploration | 5 Dec |
| Multi-apply | Handoff: in the closed pilot. Schedule document: deferred | In (owner decision, newer) |
| Visual reference | Header says PDF v5; sections 6, 7 and 17 of the handoff still describe v4 | v5 |
| Older mock-ups | Home, search and job screens predate v4/v5 | v5 wins; acceptance criteria for them need an update |
| General rules G1 to G10 | Marked "proposed, needs approval" | Needs your approval |
| Trust and safety spec | Marked draft, yet `004` implements it | Confirm the spec |
| Company verification API | `verifyCompany` is obsolete | Use `decideCompanyVerification` |
| API base path | OpenAPI: `/v1`. Server: no prefix (`/v1/plans` returns 401) | Add `/v1` |
| C1 (match percentage hidden from candidates) | Handoff calls its reading an assumption to confirm | The v5 rules page agrees; please confirm |
| Accessibility | Deliberately excluded from acceptance criteria | Decide before building the design system |
| Fonts in mock-ups | IBM Plex Sans Arabic in some, Segoe UI in others | IBM Plex Sans Arabic |

### 1.5 Decided but not yet built in the database or API

Quota 5; median salary; field preferences with change and exploration dates; interview apology and absence response; `experience_min_months`, `experience_max_months`, `match_threshold`, requirement `origin` and `is_uncertain`; 2 to 5 must-have requirements (only the maximum is enforced); salary exception approval; multi-apply with an idempotency key per application; consent text and privacy policy version stored per application. The v5 rules also say a company may mark "no-show" only if the candidate had confirmed.

---

## 2. Product module map

| Module | Owns (tables) | Phase |
|---|---|---|
| Identity & Access | `staff_users`, `staff_job_access`, `admin_users`, `otp_challenges`, `auth_refresh_tokens` | 1 |
| Organizations | `companies` | 1 |
| Candidates (profile, CV, consent, privacy rights) | `candidates`, `candidate_files`, `profile_facts`, `consents`, `consent_texts`, `deletion_requests`, `candidate_preferred_categories`, `talent_pool_entries`, `interest_checks` | 1 (talent pool after pilot) |
| Jobs & Catalog | `jobs`, `job_requirements`, `screening_questions`, `category_settings`, `job_titles`, `skills` | 1 |
| Applications | `applications`, `application_answers`, `application_status_history`, `application_deliveries`, `decisions` | 1 |
| Matching & Ranking | `match_results`, `requirement_checks` | 1 |
| Interviews | `interviews`, `voice_interviews`, `voice_answers`, `recording_access_log`, `task_submissions` | 1 (scheduling), 2 (voice) |
| Trust & Safety | `company_documents`, `company_verification_checks`, `complaints`, `job_hide_events`, `appeals`, `admin_actions` | 1 |
| Subscriptions & Billing | `plans`, `company_subscriptions`, `subscription_payments` | 1 (manual), gateway after pilot |
| Post-hire (First 90 Days) | `company_h90_settings`, `onboarding_*`, `offer_letters`, `employees`, `employee_document_access_log`, `probation_*`, `hire_outcomes` | 3 |
| Internships | 11 tables in `003` | 4, blocked on legal advice |
| Platform (shared) | `audit_log`, `platform_settings`, `notifications` | 1 |
| Acquisition & analytics | `campaigns`, `referral_codes`, `baseline_measures` | Later |

The three portals are not modules. They are presentation surfaces that consume module APIs.

Product rules every module must respect: the AI never changes an application stage; there is no automatic rejection and applying is never locked; candidates never see a percentage; consent is per purpose and never pre-checked; contact data opens only after shortlisting; the candidate experience is free; verification and ranking cannot be bought.

---

## 3. Existing technical assets

| Asset | Size | Verdict |
|---|---|---|
| `schema.sql` | 38 tables | Keep unchanged |
| `002_post_hire.sql` | 8 tables | Keep unchanged |
| `003_internships.sql` | 11 tables | Keep unchanged |
| `004_growth_trust.sql` | 9 tables | Keep unchanged |
| `005_otp_sessions.sql` | 2 tables | Keep unchanged |
| SQL suites (5) | 176 PASS lines | Keep; extend |
| `openapi.yaml` | 72 paths, 81 operations | Source of truth; needs `006` changes |
| `openapi-growth.yaml` | 28 paths, 29 operations | Same |
| `openapi-post-hire.yaml` | 20 paths, 25 operations | Phase 3 |
| `openapi-internships.yaml` | 27 paths, 29 operations | Phase 4 |
| Acceptance criteria | 4 files | Phase 1 file covers 24 screens |
| Screens | 57 HTML and PNG pairs, plus PDFs | Reference only; Arabic RTL |
| Backend | 9 source files, 3 test files | Keep and extend |
| Product documents | Handoff, tech spec, gaps, legal, trust, team, acquisition | Mostly Arabic |

OpenAPI check: no duplicate `operationId` or path across the four files. The files were not run through a full OpenAPI validator.

Migration fingerprints (SHA-256 prefix) to prove they stay unchanged:
`schema` 03af37feac888eac, `002` 744ab39fbed2a2fd, `003` 3532446e29adf549, `004` 3babd2bdc28d4261, `005` 23781206cc2498e1.

### 3.1 Backend assessment

**Works, preserve:** one transaction per request with `SET LOCAL` context from a verified token; company identity never taken from the request; staff role read from the database; OTP and refresh tokens stored as hashes, with rotation and reuse detection; stable error codes in `problem+json` without leaking internals; tests that run as the restricted role.

**Refactor:** routes, SQL and authorization checks share the same functions (no service or repository layer); errors are matched on message text; `ClaimsSchema` covers three actor types but only candidate tokens can be issued; relative path from tests to the spec folder; no `/v1` prefix.

**Missing:** logging is off (`logger: false`), so an SMS send failure is silent; no request IDs, CORS, security headers, general rate limit, health check, response schemas, OpenAPI validation; no staff or admin login.

**Cloudflare Workers compatibility:**

| Item | Assessment |
|---|---|
| Fastify | Cloudflare documents `httpServerHandler` for Express and Koa. I found no documented Fastify support. **Unproven; needs a spike.** |
| `pg.Pool` created once with `max: 10` | Not suitable. Workers need a client per request, pooled by Hyperdrive. The `Db` interface makes this a contained change. |
| `node:crypto`, `jose`, `zod` | Expected to work with `nodejs_compat`; confirm in the spike |
| `app.listen`, `process.env`, `tsx` | Needs a Workers entry point and bindings |
| `req.ip` / `trustProxy` | Use the Cloudflare client IP header, or the per-IP OTP limit is wrong or spoofable |
| `ConsoleSmsSender` | Would print OTP codes into Workers logs on a preview deployment |

**Recommendation:** keep Fastify. Spike it in `workerd` with the 26 tests' behaviour plus a Hyperdrive transaction. Consider Hono only if the spike fails, and record why.

---

## 4. Recommended system architecture

```
Browser
  │ HTTPS, same site
  ▼
apps/web  (Next.js on vinext, Worker)      UI and server rendering. No database access.
  │ service binding
  ▼
apps/api  (Fastify modular monolith)       The only holder of database credentials.
  │ Hyperdrive, query caching OFF            ├─ R2: CVs, documents, recordings (private)
  ▼                                          ├─ Queues: SMS, AI extraction, notifications
Supabase PostgreSQL  (schema `app`, RLS)     └─ Cron: scheduled jobs, as role `app_jobs`
```

**Rules**

1. One API owns all business logic. The web app does not use `supabase-js` for data and does not duplicate rules.
2. The database stays the second line of defence: RLS, constraints, `SECURITY DEFINER` functions.
3. Hyperdrive caching must be off. It is on by default, and our results depend on session context, not only query text, so a cached row could cross tenants.
4. Browser sessions use `HttpOnly`, `Secure`, `SameSite` cookies handled by the web app; no tokens in `localStorage`.
5. **No second authentication system.** The existing OTP and JWT design is the base. Supabase Auth would be a second one. Staff and admin login extends the existing design, subject to decision D3.
6. Queue and cron consumers live with the API code (a separate Worker entry if needed), not inside vinext.

**Module layout inside `apps/api`**

```
src/modules/<module>/
  routes.ts       HTTP, validation, role gate
  service.ts      business rules, transaction scope
  repository.ts   SQL only
  index.ts        the only file other modules may import
```

**Module communication:** direct in-process calls through `index.ts`. A module writes only its own tables. Cross-module work that must be atomic shares one transaction; slow or external side effects go to a queue after commit. Import boundaries are enforced by a lint rule.

**Contracts:** OpenAPI stays the contract. `packages/validators` holds Zod request schemas shared by web and API; response types are generated from OpenAPI; a contract test fails on drift.

---

## 5. Proposed monorepo structure

```
apps/
  web/            vinext app: (public), (candidate), (company), (admin); features/ per module
  api/            Fastify modules, workers entry, jobs
packages/
  ui/             shadcn/ui based, RTL first
  validators/     Zod schemas and inferred types
  api-client/     generated from OpenAPI
  config/         tsconfig, eslint, prettier
supabase/
  migrations/     the five files, copied byte for byte, timestamp names, same order
  tests/          the five SQL suites
  seed/           synthetic data only
specs/openapi/    the four YAML files
docs/             architecture/, product/, technical/, audit/
design/           HTML and PNG references
tests/e2e/        Playwright
.github/workflows/
```

Changes from your suggested layout:

- No `packages/database` or `packages/types` yet. The API is the only database consumer, so they would be empty or single-use.
- Added `api-client` and `specs/`, because OpenAPI is already the source of truth.
- Specs and migrations are **copied** into the repository. Originals stay where they are. This needs your approval.

The binary design files are large. Decide whether they go in git, git LFS or outside the repository.

---

## 6. Technology compatibility

Versions are from the npm registry on 5 December 2026. Compatibility between them is **not yet tested**.

| Technology | Latest | Recommendation and risk |
|---|---|---|
| vinext | 1.4.7 | Pin exactly. Cloudflare calls it beta |
| Next.js | 16.5.0 | vinext targets 16.x; confirm 16.5 in the spike |
| React | 19.3.1 | vinext requires `^19.3.1` |
| Vite | 8.4.1 | vinext requires `^8` |
| Node.js | local: 20.19.6 | **Must upgrade to 22 or newer** |
| pnpm | 12.26.0 (local: 9.0.0) | Pin with `packageManager` |
| TypeScript | 7.0.2 | Pin 5.9 (what the backend passes with) until tooling is verified on 7 |
| Tailwind CSS | 4.3.5 | Use v4; shadcn/ui RTL needs checking |
| Fastify | 5.12.8 | Same version the tests pass with |
| Zod | 4.6.7 (backend: 3.25.76) | One version across the repo; moving the backend to 4 is its own change |
| Turborepo | 2.11.13 | No known issue |
| ESLint | 10.16.0 | Check plugin support before choosing 9 or 10 |
| Vitest | 5.1.2 | Backend uses `node:test`. Keep it first; migrate separately if wanted |
| Playwright | 1.65.2 | No known issue |
| Wrangler | 4.171.0 | See binding configuration below |
| Supabase | n/a | Postgres only; check hosted version and region at project creation |

**Vinext findings** (from the README and Cloudflare's guide):

- Cloudflare's guide: "vinext is in beta". The README: "not yet a drop-in replacement for every application". The README calls OpenNext "more mature" and the "safer, more proven option".
- App Router, route handlers, server actions, ISR and middleware/proxy are listed as supported. `next/image` and `next/font` are partial. Cache Components are incomplete.
- Fonts: Google fonts load from a CDN at runtime. Self-host the Arabic font.
- The two sources disagree on how bindings are configured (`cloudflare.config.ts` versus Wrangler configuration).
- Neither describes custom `queue()` or `scheduled()` handlers.
- `next-intl` is not mentioned. The product is Arabic only, so keep strings in one catalogue and skip locale routing.

**Vinext spike exit criteria:** build and run in `workerd`; Arabic RTL page with self-hosted font; server-rendered public job page; protected route; service binding call to the API. If it fails, bring you the evidence before considering OpenNext.

**Supabase fit of the existing SQL** (to verify on the development project, none tested):

- Create a login role that is a member of `app_user`. Never connect as `postgres`.
- The migration role must have `BYPASSRLS`, which `SECURITY DEFINER` functions rely on.
- Keep schema `app` out of the Data API.
- `ALTER DEFAULT PRIVILEGES ... REVOKE EXECUTE` affects every later function created by the migration role.
- Check where `citext` is installed relative to the functions' fixed `search_path`.
- Shared pooler transaction mode does not support prepared statements.

**Environment strategy risks**

- Local and preview share one database: use synthetic data only, apply migrations from one controlled place, and never run the SQL suites against it (they need empty databases).
- CI uses its own throwaway PostgreSQL.
- Preview URLs must be access-protected.
- Production needs its own project, secrets, Hyperdrive configuration, buckets and queues.

---

## 7. Security risks

Nothing is deployed according to the handoff, and no current route exposes these. They matter because each future route would rely on a database guarantee that does not exist. "Confirmed" means reproduced as role `app_user` with throwaway data.

| # | Severity | Finding | Evidence |
|---|---|---|---|
| S1 | Critical | A company can change the phone number of a candidate who applied. Phone is the login identity, so this leads to account takeover. | Confirmed. `cand_self` is `FOR ALL` with no separate write check |
| S2 | Critical | A company can delete a candidate who applied, with cascading data loss | Confirmed, same cause |
| S3 | High | The app role can insert or change rows in `admin_users` (including `senior_admin`) and `admin_actions`; no RLS. Admin emails readable with no context | Confirmed |
| S4 | High | Company B can add a requirement to company A's job. 52 foreign keys do not require parent and child to share a company | One case confirmed; the rest not probed |
| S5 | High | A candidate can set their own application to `shortlisted` | Confirmed |
| S6 | High | A company can read an applicant's phone before shortlisting; rule T6 is not enforced on the column | Confirmed |
| S7 | Medium | A recruiter can promote themselves to owner | Confirmed |
| S8 | Medium | Any actor can write audit entries for another company, including a false admin actor | Confirmed |
| S9 | Medium | `notifications`, `campaigns`, `referral_codes` have no RLS | Catalogue |
| S10 | Medium | `appeals` and `deletion_requests` policies allow writes by their reader | Policy text, not probed |
| S11 | Medium | A token without an expiry is accepted | Confirmed (HTTP 200). Require `exp`, `iss`, `aud` |
| S12 | By design | Whoever can run SQL as `app_user` can set `app.actor_kind='admin'` and read everything | Confirmed. Requires strict parameterised SQL and protected credentials |
| S13 | Critical | A company can delete an applicant's profile facts and CV records (added during Phase 1) | Confirmed. The write check does not apply to `DELETE` |
| S14 | Medium | A department manager with no job assignment can read the job's applications; the assignment limit is not in the database (added during Phase 1) | Confirmed |

**Proposed fix:** a new `006_security_hardening` migration (never editing applied files) with a failing test for each finding written first. Product changes go in a separate `007`. Nothing is applied to any remote database without your approval.

**Update, 2026-12-05:** `006` is written and tested but not applied to any database. It covers S6. Two further findings came up while writing it (S15 and S16), and S11 is still open. See [security.md](../architecture/security.md#hardening-migration-006).

**Other risks**

- **Legal, can block launch:** possible licence as an electronic recruitment agency; Egypt's Law 151/2020 on cross-border transfer, with a possible need for a licence and a data protection officer. These come from the project's legal checklist, which relies on law-firm commentary. I did not verify the law and this is not legal advice.
- **Residency:** I found no Supabase region in Egypt or the Middle East. Supabase, Cloudflare, SMS and AI providers would all likely process data abroad.
- File uploads (CV, documents, recordings) need type and size limits, private buckets, short-lived links, access logging and malware handling.
- AI: CV text is untrusted input (prompt injection); send as little identifying data as possible; keep model and prompt versions.
- SMS abuse and cost: OTP limits exist; add a bot challenge and a spending cap.

---

## 8. Implementation roadmap

Each step ends with checks run and reported, then your approval.

| Step | Content | Exit criterion |
|---|---|---|
| 1. Architecture | Git init, copy specs, architecture and decision records | Documents approved |
| 1b. Two spikes | vinext; Fastify on Workers with Hyperdrive | Pass or fail with evidence |
| 2. Monorepo | pnpm, Turborepo, TS, lint, format, CI with real PostgreSQL 17 | All existing tests pass unchanged in CI |
| 3. Database | `006` security hardening, then `007` product decisions | New and old suites pass; development apply only on approval |
| 4. Backend | Module layout, logging, auth hardening, `/v1`, contract tests | 26 existing tests still pass |
| 5. Frontend | RTL design system, route groups, states from rule G1 | Playwright smoke test on a 360px viewport |
| 6. Cloudflare | Configuration for R2, Queues, Cron; no deployment | Local run only |
| 7. Staff and admin login | Email, password, 2FA | Role tests |
| 8. Product slices | Jobs, apply and multi-apply, applicants and shortlist, interview link, verification, manual subscriptions, reporting | Acceptance criteria and cross-company API tests |
| Later | Payment gateway, then voice, post-hire, internships | Per phase |

The project's schedule document proposes 12 weeks with a full team and calls itself a suggestion, not an estimate. I have not estimated effort.

---

## 9. Open architectural decisions

| # | Decision | Recommendation | Needed by |
|---|---|---|---|
| D1 | Are the zip contents the authoritative specs, and may they be copied into the repo? | Yes | Step 1 |
| D2 | Data residency against Supabase and Cloudflare | Ask the lawyer now. Build with synthetic data only; keep the design portable (plain PostgreSQL) | Before any real data |
| D3 | Staff and admin authentication | Extend the existing JWT and session design, using a vetted password and TOTP library. Alternative: Supabase Auth for staff only, which means two systems | Step 7 |
| D4 | API on Workers or a Node host | Workers if the spike passes | Step 1b |
| D5 | Approve security hardening before feature work | Yes | Step 3 |
| D6 | Include `003` internships in the database now | Yes: it composes, keeps history linear; the feature stays disabled | Step 3 |
| D7 | Confirm C1 and general rules G1 to G10 | Confirm | Step 5 |
| D8 | Accessibility target | WCAG 2.1 AA from the start | Step 5 |
| D9 | SMS, AI and payment providers | Put each behind an interface; test AI on real samples only with legal clearance | Step 8 |
| D10 | Admin portal: same web app or separate | Same app, separate route group and session, extra access protection | Step 5 |
| D11 | Design binaries in git | LFS or outside the repo | Step 1 |
| D12 | Is there a `SCREENS.md` or Blueprint v1.6 you can supply? | Supply if available | Step 1 |

---

## Sources for platform claims

- [vinext README](https://github.com/cloudflare/vinext/blob/main/README.md)
- [Cloudflare: Next.js on Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)
- [Cloudflare: Node.js HTTP on Workers](https://developers.cloudflare.com/workers/runtime-apis/nodejs/http/)
- [Cloudflare: Bringing Node.js HTTP servers to Workers](https://blog.cloudflare.com/bringing-node-js-http-servers-to-cloudflare-workers/)
- [Cloudflare: Hyperdrive query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)
- [Cloudflare: Hyperdrive connection pooling](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/)
- [Supabase: connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Supabase: regions](https://supabase.com/docs/guides/platform/regions)
