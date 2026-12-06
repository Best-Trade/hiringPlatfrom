# Architecture

Date: 2026-12-06 · Status: **proposal for owner approval.** Evidence labels as in `PROJECT-AUDIT.md`: **[V]** verified, **[R]** reported, **[U]** unknown.

## 1. Product in one paragraph

An Egyptian recruitment platform. A company sets requirements for a job; a candidate applies; the system ranks and summarises **with evidence** (every fact has a source: CV, answer, interview); **a human always decides, the AI never moves an application between stages**. The candidate is free; companies pay a monthly subscription. First sector: social media; first city: Greater Cairo. [HANDOFF §1]

Invariants every module must keep **[R: HANDOFF §5, ACCEPTANCE-CRITERIA G4–G7]**:

- No automatic rejection; applying is never locked.
- The candidate never sees a percentage; the company sees three separate scores (match, coverage, confidence), never one merged score.
- Consent is per purpose, per scope (company or job), never pre-ticked, withdrawal is permanent and as easy as granting.
- Contact data opens only after shortlisting, and the opening is logged.
- Verification and ranking cannot be bought.
- Every status change, decision and sensitive read is logged and the log is append-only.

## 2. First-release scope (closed pilot)

| In | Deferred after the pilot | Out of the first release |
|---|---|---|
| Authentication (candidate OTP; company staff and admin login), candidate profile and CV with AI extraction, jobs with social-media template and admin review, apply and **multi-apply**, quota, consents and withdrawal, simple AI appeal, applicants and evidence shortlist, candidate profile for companies, interview scheduling by SMS link (+ apology and absence), company verification, reporting and auto-hide, manual subscriptions, admin hub | Talent pool, settings and team, advanced dashboard, salary and skills statistics UI, WhatsApp, payment gateway | Phase 2 voice interview, Phase 3 First 90 Days, Phase 4 internships (blocked on a lawyer) |

Source: `DEVELOPER-HANDOFF.md` §3 and §4 (C9). Open items that change this scope: U-01, U-02, U-05, U-10 in `PROJECT-AUDIT.md`.

## 3. System architecture

```
Browser
  │ HTTPS (same site, HttpOnly cookies)
  ▼
apps/web  — Next.js App Router on Cloudflare Workers (adapter decided by proof of concept)
  │  Server Components, Server Actions for UI mutations. NO database access, NO business rules.
  │  service binding (internal, carries the verified client IP)
  ▼
apps/api  — Fastify modular monolith (Workers entry or Node host, decided by spike)
  │  the ONLY holder of database credentials; verifies JWT; one transaction per request
  │  Hyperdrive (query caching OFF)
  ▼
Supabase PostgreSQL — schema `app`, RLS forced, SECURITY DEFINER functions
                      Supabase Data API (PostgREST) DISABLED for this project
  ├─ R2 (private buckets): CVs, company documents, recordings (later)
  ├─ Queues: SMS, CV extraction, notifications
  └─ Cron Triggers: scheduled jobs, run as DB role `app_jobs`
Turnstile on public forms and OTP requests; WAF rate rules in front of the API.
```

Rules that follow from the brief and the specs:

1. One API owns all business logic. The web app calls it; it does not duplicate rules and does not use `supabase-js` for data.
2. The database is the second line of defence, not the first: API role gate → membership check inside the transaction → RLS, grants, constraints.
3. Authentication is the documented custom OTP/JWT design. **Supabase Auth is not used** (brief §2; handoff D-04).
4. External providers (SMS, AI, payments, storage) sit behind interfaces defined in the owning module and injected at the composition root.

### Per-request flow in the API **[V]** (matches `apps/api/src/db/session.ts`)

1. Verify the JWT signature, `exp`, `iss`, `aud` (the last three are **not** enforced by the code today: S11).
2. Derive actor and tenant from verified claims only; ignore any `company_id`, `candidate_id` or `user_id` in body, query or headers.
3. `BEGIN`; `set_config('app.actor_kind' | 'app.company_id' | 'app.candidate_id' | 'app.user_id', …, true)` (transaction-local).
4. For staff: read the role from `staff_users` in the same transaction; it is **not** taken from the token.
5. Execute the operation (service → repository, parameterised SQL only).
6. `COMMIT` or `ROLLBACK`; release the connection. Missing context returns **zero rows** (fail closed) **[V]**.

## 4. Modules (modular monolith)

The brief's list, mapped to the specs. "Tables" are existing tables, not new design.

| Module | Owns (tables) | Release |
|---|---|---|
| Authentication & Sessions | `otp_challenges`, `auth_refresh_tokens`, `staff_users`, `admin_users` (+ staff credentials: new) | Pilot |
| Candidates | `candidates`, `candidate_preferred_categories` (C4 columns new) | Pilot |
| Candidate Profiles | `profile_facts`, `candidate_files` | Pilot |
| CV Processing | extraction results into `profile_facts` | Pilot (provider open) |
| Companies | `companies` (there is no separate leads table **[V]**; where `createCompanyLead` stores its data is to be confirmed) | Pilot |
| Company Verification | `company_documents`, `company_verification_checks` | Pilot |
| Jobs | `jobs`, `job_requirements`, `screening_questions`, `category_settings`, `job_titles`, `skills` | Pilot |
| Applications | `applications`, `application_answers`, `application_status_history`, `application_deliveries`, `decisions` | Pilot |
| AI Matching | `match_results`, `requirement_checks` | Pilot |
| Shortlisting | read models over applications + matching, `unlock_contact()` | Pilot |
| Interviews | `interviews` (scheduling), apology/absence (new) | Pilot; voice = phase 2 |
| Consent & Privacy | `consents`, `consent_texts`, `deletion_requests` | Pilot |
| Appeals | `appeals` | Pilot |
| Trust & Safety | `complaints`, `job_hide_events`, `admin_actions` | Pilot |
| Notifications | `notifications`, `interest_checks` | Pilot |
| Billing & Subscriptions | `plans`, `company_subscriptions`, `subscription_payments` | Pilot (manual); gateway later |
| Administration | platform settings, review queues | Pilot |
| Talent Pool | `talent_pool_entries` | After pilot |
| Post-Hire = First 90 Days (one module, see D-17) | `offer_letters`, `employees`, `onboarding_*`, `probation_*`, `hire_outcomes` | Phase 3 |
| Internships | 11 tables of `003` | Phase 4 |
| Platform (shared) | `audit_log`, `platform_settings` | Pilot |

### Module layout in `apps/api`

```
src/modules/<module>/
  routes.ts        HTTP, Zod validation, role gate (follows x-roles in OpenAPI)
  service.ts       business rules, transaction scope
  repository.ts    SQL only (parameterised)
  index.ts         the only file other modules may import
src/platform/      db session, auth, errors, logging, config, queue/cron adapters
src/providers/     sms/, ai/, storage/, payments/ interfaces + implementations
```

Dependency rules: a module writes only its own tables; cross-module calls go through `index.ts`; atomic cross-module work shares one transaction; slow or external side effects go to a queue **after** commit; import boundaries enforced by a lint rule. The earlier backend (9 files **[V]**) has routes, SQL and checks mixed; it is refactored into this layout, not discarded.

## 5. Contracts and shared code

OpenAPI 3.1 stays the contract (four files, 164 operations **[V]**). Zod request schemas live in `packages/contracts`; response types are generated from OpenAPI; a contract test fails on drift. Errors are `application/problem+json` with a stable `code` and `message_ar` **[R: HANDOFF §8]**.

## 6. Repository structure

Adapted from the brief's proposal to what exists. Nothing existing is discarded; the specs and migrations are **copied**, never edited.

```
apps/
  web/                 Next.js (route groups: public, candidate, company, admin)
  api/                 Fastify modules + Workers/cron/queue entry
packages/
  contracts/           Zod schemas, generated API types
  config/              tsconfig, eslint, prettier presets
  shared/              only what two apps really share (add when needed)
database/              ← brief's name; the earlier repo used `supabase/`
  migrations/          001…005 byte-identical, 006+ new; timestamp names
  tests/               SQL suites
  seed/                synthetic data only
infrastructure/cloudflare/   wrangler config per environment, queue and cron definitions
specs/openapi/         the four YAML files
docs/                  architecture, ADRs, audit, product source
design/                HTML/PNG references (large: decide git LFS or external, ~18 MB)
tests/e2e/             Playwright
.github/workflows/
```

Decision needed: use `database/` (brief) or `supabase/` (Supabase CLI default and the earlier repo). Recommendation: `supabase/` for CLI compatibility, with `database/` documented as an alias. Open item: the repository's location (U-11).

## 7. Frontend standards

- Server Components by default; Client Components only for interaction. Server Actions for UI mutations that call the API; they are not a second backend.
- Loading, empty, error and success states on every screen (G1). Mobile-first at 360 px, touch targets ≥ 44 px (G3). Arabic RTL first-class (G2), IBM Plex Sans Arabic self-hosted.
- No percentage in any candidate screen (G4): enforced by a test that searches candidate routes for `%` match output.
- Design source: `screens-v5/*.png` and `19-Rules.png` win over the older `screens/*.html`.

## 8. Background work

Scheduled jobs from `TECH-SPEC` ("Jobs" table) plus `enforce_subscription_states`, `escalate_overdue_reports`, `purge_auth_artifacts`, `subscriptions_to_remind`, `verification_renewal_due` **[R: HANDOFF §12]**. They run as database role `app_jobs` (no table privileges, only the named functions). Queue consumers and cron handlers live with the API code, not inside the Next.js adapter, because neither vinext nor OpenNext documents custom `queue()` / `scheduled()` handlers **[R]**.
