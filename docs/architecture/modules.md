# Modules

Modules follow business ownership, not portals. Candidate, company and admin screens are three views over the same modules.

## Ownership

A module is the only code that writes its tables.

| Module | Tables | API operations (examples) | Phase |
|---|---|---|---|
| `platform` | `audit_log`, `platform_settings`, `notifications` | settings, audit logs, SMS status webhook | 1 |
| `identity` | `staff_users`, `staff_job_access`, `admin_users`, `otp_challenges`, `auth_refresh_tokens` | OTP, staff login, refresh, logout, team | 1 |
| `organizations` | `companies` | company leads, create company | 1 |
| `candidates` | `candidates`, `candidate_files`, `profile_facts`, `consents`, `consent_texts`, `deletion_requests`, `candidate_preferred_categories`, `talent_pool_entries`, `interest_checks` | profile, files, facts, consents, data access, export, deletion, preferred categories, talent pool | 1 |
| `subscriptions` | `plans`, `company_subscriptions`, `subscription_payments` | plans, my subscription, trial, manual payment, payment webhook | 1 |
| `jobs` | `jobs`, `job_requirements`, `screening_questions`, `category_settings`, `job_titles`, `skills`, `campaigns`, `referral_codes` | public jobs, company jobs, review queue, catalog, sector stats, share links | 1 |
| `matching` | `match_results`, `requirement_checks` | none public; computes and answers queries | 1 |
| `applications` | `applications`, `application_answers`, `application_status_history`, `application_deliveries`, `decisions`, `task_submissions` | apply, withdraw, quota, applicant list, shortlist, stage change, contact unlock, decision | 1 |
| `interviews` | `interviews`, `voice_interviews`, `voice_answers`, `recording_access_log` | schedule, SMS link actions, attendance, voice interview, recordings, blind rating | 1, 2 |
| `trust-safety` | `company_documents`, `company_verification_checks`, `complaints`, `job_hide_events`, `appeals`, `admin_actions` | verification, reports, job hiding, appeals, admin actions | 1 |
| `post-hire` | `company_h90_settings`, `onboarding_template_items`, `offer_letters`, `employees`, `onboarding_items`, `employee_document_access_log`, `probation_reviews`, `probation_decisions`, `hire_outcomes` | offers, employees, onboarding, probation, hire results | 3 |
| `internships` | the 11 tables of migration 003 | `openapi-internships.yaml` | 4 |

`baseline_measures` has no operation in the specifications and gets no module until one exists.

## Boundary choices

| Choice | Reason |
|---|---|
| Verification sits in `trust-safety`, not `organizations` | It is a review workflow with documents, calls and admin decisions. It changes `companies.verification` only through database functions |
| Consent and privacy requests sit in `candidates` | They are the candidate's rights over the candidate's own data |
| Appeals sit in `trust-safety` | They are cases that a company or admin must resolve |
| Quota sits in `applications` | It is counted from `application_deliveries` |
| Shortlist and applicant list sit in `applications`; `matching` only computes | Keeps dependencies one-way and keeps the AI unable to change a stage |
| Notifications sit in `platform` | Many modules send them; none owns delivery |
| No `admin` module | Admin is a role. Each module exposes its own admin operations |

## Dependencies

A module may import only from modules on lower levels, and only through their `index.ts`.

```
8   trust-safety
7   interviews      post-hire      internships
6   applications
5   matching
4   jobs
3   subscriptions
2   organizations   candidates
1   identity
0   platform
```

| Module | May depend on |
|---|---|
| `platform` | nothing |
| `identity` | platform |
| `organizations` | identity, platform |
| `candidates` | platform |
| `subscriptions` | organizations, platform |
| `jobs` | organizations, subscriptions, platform |
| `matching` | jobs, candidates, platform |
| `applications` | jobs, candidates, subscriptions, matching, platform |
| `interviews` | applications, candidates, platform |
| `post-hire` | applications, organizations, identity, platform |
| `trust-safety` | organizations, jobs, candidates, applications, interviews, platform |
| `internships` | organizations, candidates, identity, platform |

The graph has no cycles. `pnpm check:modules` (scripts/check-module-boundaries.mjs, part of `pnpm check` and CI) enforces this table and the `index.ts` rule; keep its copy of the table in step with this one.

The staff member's role is read through `StaffAccess` in `src/shared/`: it is part of the request's authorization, like the session context, so every module may use it without depending on `identity`.

## Communication

| Need | Mechanism |
|---|---|
| Read or command on a lower module | Direct function call through its `index.ts`, passing the current transaction |
| A lower module must cause something above it, atomically | In-process event, handled synchronously in the same transaction. Example: `jobs` closes a job, `applications` marks open applications `job_closed` |
| Slow or external work (SMS, AI extraction, transcription) | Record the intent in the transaction, then process from a queue |
| Read-only screens spanning modules (company dashboard) | A view composer in `src/views/` calls several modules' queries. It writes nothing |

`matching` receives the application, job and candidate identifiers in its queue message, so it never imports `applications`.

## Known exception: database functions

Several existing `SECURITY DEFINER` functions and triggers write across module tables in one step. For example, `respond_offer` updates the application, the decision, the hire outcome and creates the employee. They stay as they are.

Rule: each function has one owning module, which is the only code that calls it. The owner of an offer response is `post-hire`.

## Product rules no module may break

1. The AI never changes an application stage.
2. No automatic rejection. Applying is never locked by a requirement, experience or percentage.
3. Candidates never receive a percentage.
4. Consent is separate per purpose; withdrawal is final.
5. Contact data opens only from the shortlist onwards, and each opening is logged.
6. The candidate experience is free. Rank and the verified badge cannot be bought.
7. No sharing of candidate data or ratings between companies.
8. Job requirements may not concern age, gender, religion, marital status or appearance.
