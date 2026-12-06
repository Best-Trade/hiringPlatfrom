# Project Audit — Phase 0

Date: 2026-12-06 · Status: **draft for owner approval. No Phase 1 work has started.**

## How to read this document

Every factual claim carries one of three evidence labels.

| Label | Meaning |
|---|---|
| **[V]** | Verified by me in this session by running something or reading the source myself. The method is stated. |
| **[R]** | Reported by a project document or by an earlier session's notes. I did not re-verify it. |
| **[U]** | Unknown, or could not be checked. |

Authority order used to resolve conflicts between documents (newest approved wins, nothing proposed is treated as approved):

1. `DEVELOPER-HANDOFF.md` §4, owner decisions of 5 Dec 2026 (C1–C9).
2. The v5 design reference: `1-Core/for-developers/screens-v5/19-Rules.png` and `صفحة القطاع — النسخة 5.pdf`.
3. `GAPS-AND-PRIORITIES.md`, owner decisions of 3 Dec 2026 (S1–S6, #1, #3 and the subscription decisions).
4. `TECH-SPEC-v0.6.md` (2 Dec) and the SQL and OpenAPI files.
5. Anything marked "proposed" or "draft" is **not** a decision: G1–G10, screens 17–24 criteria, `TRUST-SAFETY-SPEC.md`.

---

## 1. What exists today

| # | Location | What it is | State |
|---|---|---|---|
| 1 | `E:\Platform-Plan.zip` (38 MB, 4,476 entries) | The **complete** specification archive | **[V]** Authoritative source. I extracted it (without `node_modules`) and read from it. |
| 2 | `E:\Platform-Plan\Platform-Plan\` | The same material, extracted | **[V] Incomplete.** No `2-Voice-Interview`, `3-First-90-Days` or `4-Internships` files, and no `1-Core/server/src` or `test`. Files present in both places are byte-identical (SHA-256 on 5 files). Do not treat this folder as complete. |
| 3 | `E:\Platform-Plan\*.pdf` | 4 design PDFs. `النسخة 5` (5 Dec) is the newest | **[V]** present. I read the v5 rules page as PNG. I did not read the PDFs page by page. |
| 4 | Earlier-session repo (git, 3 commits on `phase-1/foundation`) | Imported specs, architecture docs, `006` hardening migration and test, backend, pnpm/Turborepo scaffold | **[V]** Found in a temporary folder (`%TEMP%\claude\s\613632179060\scratchpad\clean-clone`). Its `origin` (`E:/HiringPlatForm SAAS`) **no longer exists**. I saved a verified git bundle: `E:\Platform-Plan\docs\artifacts\earlier-session-phase1-foundation.bundle`. |
| 5 | Earlier-session test logs | Logs of a Cloudflare Worker harness (7/7 pass), a web app (17 tests) and a full turbo check | **[R]** The code that produced them is **not in the committed history** and I could not find it anywhere on this machine (searched the scratchpad, `E:`, Desktop, Documents, Downloads, the `E:` recycle bin). Treat those results as unproven and the code as lost. |
| 6 | `E:\Talent Project\repo` and `C:\Users\egypt\talent-MobApp` | The **Talents** product: a talent marketplace (Next.js 15, Supabase, Cloudflare Pages) and its Expo app | **[V]** A different product with its own live Supabase project. Not a source for this platform. |
| 7 | Connected Supabase and Cloudflare accounts | Only `aladdin-*` resources: 2 Supabase projects (`eu-west-3`, `eu-west-1`), 9 Workers, 7 R2 buckets, 1 Hyperdrive | **[V]** (read-only listing). **Nothing exists for this platform.** The accounts are shared with another production system. |

### Documents the specs cite that are not in the archive **[V]**

`Master Product Blueprint v1.6` (named "the only reference"), `SCREENS.md`, `1-Core/screens/index.html`, `tech/README.md`. Without them, rule origins can't be traced.

---

## 2. Verification I performed, and its limits

| Check | Result | Method and limit |
|---|---|---|
| Table count | **68** tables across `schema` (38), `002` (8), `003` (11), `004` (9), `005` (2) | **[V]** regex count of `CREATE TABLE`. Matches the handoff. |
| API operations | **164** (81 + 29 + 25 + 29), no duplicate `operationId` anywhere | **[V]** regex count. **Not** run through an OpenAPI validator. |
| Migrations 001–005 vs the archive | Byte-identical (SHA-256) | **[V]** |
| SQL suites, original chain 001–005 | All pass: T 11, P+S 21, H 45, I 39, growth 57 | **[V]** PGlite 0.6.1, a fresh in-memory database per suite. These counts match `TECH-SPEC` exactly; the earlier audit's counts were one higher per suite. |
| SQL suites, chain 001–006 | All pass, plus `security_hardening_test.sql` **121** checks | **[V]** same engine. |
| Tenant-isolation probe (S1, S2, S3, S5, S6, S7, S13) | On the **original** schema every attack **succeeds** as the restricted role. With `006` every one is blocked or returns 0 rows. | **[V]** my own script `probe-tenant.mjs`, run as `app_user`, not the owner. Reproduced independently of the earlier session. |
| Fail-closed with no session context | Reads return 0 rows | **[V]** same probe. |
| Token without `exp` is accepted (S11) | True: `jwtVerify` is called with no required claims | **[V]** read `apps/api/src/auth/jwt.ts`. Not exercised over HTTP. |
| Backend `tsc` and 26 tests | **Not run by me** | Dependencies in the clone are unlinked and local Node is 20 while the repo pins ≥22. Earlier session's result is **[R]**. |
| Real PostgreSQL, Supabase, Cloudflare Workers | **Never run.** | Everything above is PGlite. The handoff itself says so (§1 header), while `TECH-SPEC` claims "116 checks pass on PostgreSQL 16": see conflict D-14. |

---

## 3. Confirmed requirements (owner-approved)

Source in brackets. These are safe to build.

- **Product:** Egyptian recruitment platform. Evidence-based ranking; **the decision is always a human's; the AI never changes an application stage**. [HANDOFF §1; TECH-SPEC decision 2]
- **Scope of first release = closed pilot**: first sector social media, Greater Cairo, 3 months, 10 companies and 200 invited candidates; success = 10 companies and 5 hires. [HANDOFF §1, §3; GAPS #3]
- **Pilot screens:** home, search, sector page, job details and apply, profile and CV, my applications, my consents, simple AI appeal, post job (social media template), applicants, evidence shortlist, candidate profile, interview scheduling by SMS link, admin hub, manual subscriptions, verification, reporting, **multi-apply (C9)**. [HANDOFF §3]
- **Deferred after the pilot:** talent pool, settings and team (owner suffices), advanced dashboard, salary and skills statistics UI, WhatsApp, payment gateway, phases 2–4. [HANDOFF §3]
- **C1** Applying is never locked by a percentage or a condition. The percentage is visible **to the company only** (filter and sort). The candidate sees per-requirement status, no aggregate number. *(HANDOFF flags it "confirm with owner"; the v5 rules page agrees [V].)*
- **C2** Weekly application quota = **5** in the pilot (editable by admin); renews Saturday 00:00 Cairo time; charged when the application is delivered; failed send or edit = no charge; withdrawing does not refund. 
- **C3** Salary statistic = **median** of min and of max separately, net salary, ≥ 10 jobs, last 90 days.
- **C4** Two main fields changeable every 30 days plus a 14-day exploration field with the same quota.
- **C5** Absence: free SMS apology until 2 hours before; the company may mark "no-show" only if the candidate had confirmed; candidate answers within 48 h; **no quota penalty**, but unapologised absences are recorded for later review. A company's opinion on absence is never shown to other companies.
- **C6** Requirements: 2–5 must-have plus nice-to-have; experience counted in-field; experience is a **warning flag**, not a lock; "uncertain" requirements become a mandatory yes/no question at apply time; no age, gender, religion, marital-status or appearance requirements (admin rejects at review).
- **C7** The company may change the default match threshold in both directions (it is only a filter).
- **C8** Salary is mandatory at publish; "to be set in interview" needs admin approval.
- **C9** Multi-apply inside the pilot: per-application consent and question, an idempotency key per application, partial success.
- **Subscriptions:** 499 / 1,499 / 3,499 EGP (hypotheses); trial 14 days (60 for the first 10 companies); grace 7 days; retention 90 days. Manual payment during the pilot. [GAPS #1; HANDOFF §1]
- **Architecture rules:** one-transaction-per-request with `SET LOCAL` context from a verified JWT; no browser database access; staff role read from the database each request; no `EXECUTE` for `PUBLIC`; applied migrations are never edited. [HANDOFF §8; TECH-SPEC]
- **Stack:** the brief in this task fixes Next.js, Fastify, Supabase (Postgres only), Cloudflare. (The handoff §8 had left the frontend open.)

## 4. Unresolved requirements (owner or lawyer must decide)

| ID | Question | Blocks |
|---|---|---|
| U-01 | **Is the platform an "electronic recruitment agency" needing a Ministry of Labour licence?** [R: `LEGAL-CHECKLIST.md` §1, from law-firm commentary, not the official text] | Public launch |
| U-02 | **Cross-border personal-data transfer (Law 151/2020).** Supabase, Cloudflare, SMS and AI providers all process data abroad. The handoff §14 recommends **no transfer abroad until a lawyer answers**. The task brief mandates Supabase and Cloudflare. | Any real user data |
| U-03 | Confirm C1 (percentage hidden from candidates). | Frontend |
| U-04 | Approve G1–G10 general rules ("proposed"). | Frontend |
| U-05 | Approve screens 17–24 criteria and `TRUST-SAFETY-SPEC.md` (still headed "draft"; `004` already implements it). | Trust features |
| U-06 | Accessibility target. G-rules deliberately exclude it (GAPS #17). | Design system |
| U-07 | SMS, AI (CV extraction, matching), payment providers. None chosen. | Integrations |
| U-08 | Staff and admin authentication design (email + password, admin + 2FA). Not built. | Company and admin portals |
| U-09 | Who approves the job-title and skill lists (seeded `approved=false`). | Job publishing |
| U-10 | Is the UI Arabic-only? G2 says "all strings in one place for translation"; the mock-ups are Arabic. | i18n design |
| U-11 | Where does the repository live? Its earlier home no longer exists. | Phase 1 start |
| U-12 | AI cost per applicant is unknown (`TEAM-SCHEDULE-COST.md` cells empty); package limits assume positive margin. | Pricing |
| U-13 | Consent texts (`consent_texts`) and privacy policy need legal text. | Real users |

---

## 5. Documentation conflicts

"Decision" is the authoritative reading by the order above. Rows marked **needs owner** must not be implemented on assumption.

| ID | Topic | The documents disagree | Decision / action |
|---|---|---|---|
| D-01 | Weekly quota | GAPS S1 = 10; DB `weekly_application_limit` = 10 and `ACCEPTANCE-CRITERIA` §17 "من 10"; HANDOFF C2 and v5 = **5** | **5.** Setting change via a new migration; update `growth_trust_test.sql`; fix §17 text. |
| D-02 | Lock on match percentage | v4 design locks apply; GAPS S3 and G5 never lock; HANDOFF C1 no lock, % to company only | **C1.** Needs owner confirmation of the "company only" reading (U-03). |
| D-03 | Salary statistic | GAPS S4 = p10–p90; DB `sector_salary_stats` uses p10/p90; C3 = median | **Median.** Change function, `openapi-growth.yaml`, tests. |
| D-04 | Candidate fields | GAPS S2: display preference, exploration "removed"; C4 + v5: 30-day lock and 14-day exploration | **C4/v5.** New columns (last change date, exploration field and start). |
| D-05 | Multi-apply | `TEAM-SCHEDULE-COST` and GAPS: deferred; HANDOFF C9: in the pilot | **In.** The 12-week schedule is stale. |
| D-06 | Trust & Safety status | `TRUST-SAFETY-SPEC.md` says "draft, do not touch SQL until approved"; `004` implements it and is called tested | **Needs owner** approval (U-05). Treated as implemented but unapproved. |
| D-07 | G1–G10 | "Proposed" in `ACCEPTANCE-CRITERIA.md`, yet HANDOFF §7 and the roadmap depend on them | **Needs owner** (U-04). |
| D-08 | Company verification op | `openapi.yaml` `verifyCompany` (verified/rejected) vs `decideCompanyVerification` (adds `needs_correction`, forces the call) | **`decideCompanyVerification`.** Retire `verifyCompany`. |
| D-09 | Route naming | `openapi.yaml`: **26** paths under `/company`; the other three files: **33** under `/employer` [V] | Pick one before company routes are built (`/employer` is the majority). |
| D-10 | Is `003` internships in the Phase 1 database? | `1-Core/TECH-README.md`: "003 is not here; added in Phase 4". `004` header: run after `003` "if Phase 4 is added"; growth tests run on `schema+002+004` only. Earlier-session `006` **requires** `003`. | **Needs owner.** Including `003` creates 11 tables for a feature blocked on legal advice. Alternative: make `006` independent of `003`. |
| D-11 | Visual reference | HANDOFF §6–7, §17 still describe v4; its header says v5 is the reference; `1-Core/screens/*.html` predate v4 | **v5.** Only 13 screens exist as v5 images; the rest must be reconciled with v5 rules. |
| D-12 | API base path | OpenAPI servers `https://api.example.com/v1`; earlier audit says the server has no `/v1` prefix | **[R]** `/v1`. Not re-tested. |
| D-13 | Hosting | HANDOFF §14: prefer hosting in Egypt; no transfer abroad until lawyer; Brief: Supabase + Cloudflare | **Conflict with U-02.** Synthetic data only until the lawyer answers. |
| D-14 | Where the tests ran | `TECH-SPEC` §"المجموع": "116 checks pass on PostgreSQL 16 (2 Dec)"; HANDOFF §1: "PGlite only, not a real database" | Treat as **never run on real PostgreSQL**. First Phase 1 task. |
| D-15 | Table and test totals | `TECH-SPEC`: 57 tables and 116 checks (before `004`/`005`); HANDOFF: 68 | 68 [V]. TECH-SPEC predates `004`/`005`. |
| D-16 | Duplicate test ID | `I2` appears twice in `TECH-SPEC` | Rename when tests are touched. |
| D-17 | "Post-Hire" vs "First 90 Days" | The brief lists them as two modules; in the specs they are one (`002_post_hire.sql` = phase 3) | One module (`post-hire`). |
| D-18 | Salary/skills statistics | HANDOFF §3 defers the UI; C3 asks the DB function to change now | Change the DB function now, defer the UI. |
| D-19 | Absence rule | v4: "3 absences = quota 3"; C5 and v5: no penalty, record only | **C5/v5.** |
| D-20 | Fonts | Mock-ups use IBM Plex Sans Arabic and Segoe UI | IBM Plex Sans Arabic, self-hosted. |
| D-21 | OTP rate-limit text | `ACCEPTANCE-CRITERIA` §3: wrong code 3 times → wait 10 min; the database uses `otp_*` settings | Confirm values against `005` when auth is built. |

---

## 6. Security risks

Full architecture in `SECURITY-ARCHITECTURE.md`. IDs S1–S16 follow the earlier audit. "Probed" = I reproduced it on the original schema.

| ID | Severity | Risk | Evidence |
|---|---|---|---|
| S1 | **Critical** | A company can rewrite an applicant's login phone (account takeover) | **[V] probed**; blocked by `006` |
| S2 | **Critical** | A company can delete an applicant | **[V] probed**; `006` → 0 rows |
| S13 | **Critical** | A company can delete an applicant's profile facts | **[V] probed**; `006` → 0 rows |
| S5 | High | A candidate can shortlist themselves | **[V] probed**; blocked by `006` |
| S6 | High | A company reads a phone before shortlist (breaks rule T6) | **[V] probed**; `006` → permission denied |
| S3 | High | The app role can insert a `senior_admin` | **[V] probed**; blocked by `006` |
| S7 | Medium | A recruiter promotes themselves to owner | **[V] probed**; blocked by `006` |
| S4 | High | 52 foreign keys do not bind parent and child to the same company | **[R]**; `006` adds composite keys; not probed |
| S8–S10, S14–S16 | Medium | Audit forgery, un-tenanted tables, appeal and deletion write rules, department-manager scope, reporter identity visible, company can create applications | **[R]**; covered by the 121 `006` checks which pass |
| S11 | Medium | Token with no `exp`/`iss`/`aud` accepted | **[V]** by code read; **still open** |
| S12 | By design | Anyone who can run SQL as `app_user` can set `app.actor_kind='admin'` and read everything | The database trusts the server by design. Mitigation: parameterised SQL only, credentials held by the API alone. |
| S17 (new) | Medium | **HS256 shared secret**, single key, no `kid`/rotation | **[V]** read |
| S18 (new) | Medium | `ConsoleSmsSender` prints OTP codes. The code refuses `NODE_ENV=production` but a Preview Worker would log them | **[V]** read |
| S19 (new) | High | **`006` has never run on real PostgreSQL or Supabase.** Supabase's default grants on `public` and its role attributes may differ from PGlite | **[U]** |
| S20 (new) | High | Plain-text credential files in `Desktop\Work BS Talent` (e.g. `db-pass.txt`, `mob- Keys.txt`, `token_talent.txt`) | **[V]** names seen only. **I did not open them.** They likely belong to Talents. Rotate and remove from the Desktop. |
| S21 (new) | Medium | Accounts are **shared with a live production system** (Aladdin). A wrong project or token could touch it | **[V]** |
| S22 | Medium | CV files contain the phone number, and a linked company sees the file record before shortlist | **[R]** open |

`006` itself **[V]**: it drops and recreates 7 policies and revokes grants. It removes no data. It has not been line-reviewed by me; I tested its behaviour.

## 7. Infrastructure risks

| ID | Risk | Evidence / mitigation |
|---|---|---|
| I-01 | **Fastify on Workers is undocumented.** Cloudflare's `httpServerHandler` documents Express and Koa; Cloudflare said it hopes to add Fastify. | **[V]** web search of Cloudflare's own posts. Spike needed. Fallback: Hono (the backend has 9 source files, so switching is cheap now). |
| I-02 | **vinext is labelled experimental/beta by Cloudflare**; a "1.0" announcement exists, content unread. | **[V]** search results. Pin the exact version; a proof of concept is mandatory (brief §2). OpenNext (1.20.20, published 2026-12-04) is the fallback. |
| I-03 | `pg.Pool({max:10})` created once does not suit Workers. Use a client per request through Hyperdrive. | **[V]** read `db/pg.ts`. |
| I-04 | **Hyperdrive query caching must be off.** Results depend on session context, so a cached row could cross tenants. | **[V]** the existing Aladdin Hyperdrive config has caching disabled (good precedent). |
| I-05 | Supabase pooler and session context: `SET LOCAL` works only inside one transaction; the transaction-mode pooler has no prepared statements. | **[R]** |
| I-06 | `app_user` is `NOLOGIN` in `schema.sql`. Supabase needs a login role that is a member of it. `BYPASSRLS` for the migration owner must be checked on Supabase. | **[V]** read; **[U]** on Supabase. |
| I-07 | Data residency: Supabase region list not retrievable here; earlier audit found no Egypt/Middle-East region. Existing projects are in the EU. | **[U]** verify at project creation. |
| I-08 | Local toolchain mismatch: Node 20.19.6, pnpm 9.0.0 vs repo pins Node ≥22.13, pnpm 11. `wrangler` needs ≥22.12; `vitest 5` needs ^22.12. | **[V]** |
| I-09 | Backups: spec requires daily backup, 14-day point-in-time restore, quarterly restore drill. Depends on the Supabase plan. | **[U]** |
| I-10 | The earlier Worker/web code is lost (§1 #5). | **[V]** not found. |
| I-11 | The only copy of the earlier git history lives in a temp folder. | Mitigated: bundle saved to `E:\Platform-Plan\docs\artifacts\`. |

## 8. Missing acceptance criteria **[V]**

Computed by matching every `operationId` against the four `ACCEPTANCE-CRITERIA.md` files.

| API file | Operations | With criteria | **Without** |
|---|---|---|---|
| `openapi.yaml` | 81 | 59 | **22**: `staffLogin`, `getTask`, `submitTask`, `listCompanyJobs`, `getCompanyJob`, `closeJob`, `getJobShareLinks`, `inviteToVoiceInterview`, `markAttendance`, `listCompanyAppeals`, `resolveAppealAsCompany`, `createCompany`, `revertAdminAction`, `resolveAppealAsAdmin`, `listDeletionRequests`, `listComplaints`, `updatePlatformSettings`, `getBlindRatingQueue`, `submitBlindRating`, `getAgreementReport`, `getAuditLogAdmin`, `transcriptionWebhook` |
| `openapi-growth.yaml` | 29 | 22 | **7**: `refreshSession`, `logout`, `paymentWebhook`, `listJobTitles`, `listSkills`, `getSectorStats`, `setPreferredCategories` |
| `openapi-post-hire.yaml` | 25 | 17 | 8 (phase 3) |
| `openapi-internships.yaml` | 29 | 21 | 8 (phase 4) |

Also missing entirely (HANDOFF §10, §12): any operation for **multi-apply**, absence and apology, v5 candidate fields, mandatory screening questions, salary-exception review. No criteria exist yet for the sector page (`Sector`, drafted only in `GAPS-AND-PRIORITIES.md` §5), "my fields", consent and policy version stored per application, and staff/admin login. Screens 3, 7, 8, 11 of v5 need reconciling with the `screens/*.html` mock-ups.

## 9. What the earlier session did (so it is not repeated or lost)

Reviewed in this audit: its Phase 0 audit (`docs/audit/PHASE-0-AUDIT.md`) and decision log. I re-derived and agree with its counts, its security findings (reproduced S1–S3, S5–S7, S13) and its 006 behaviour. I **disagree or add** on: PASS-line counts (off by one per suite), D-10 (it accepted `003` into the chain without an owner decision), D-09 and S17–S22, and the framing of vinext as "beta" (sources say experimental). Its roadmap is reused in `IMPLEMENTATION-ROADMAP.md`.
