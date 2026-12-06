# Security Architecture

Date: 2026-12-06 · Status: **proposal for owner approval.** Labels: **[V]** verified by me, **[R]** reported, **[U]** unknown.

## 1. Principles

1. The **database enforces tenant isolation independently** of the API and the UI.
2. Identity comes **only** from a verified token. Any `company_id`, `candidate_id`, `user_id` in a body, query or header is ignored (test T-API-1 below).
3. Missing context **fails closed** (zero rows). **[V]** reproduced.
4. Ordinary requests never use a privileged connection. No `service_role` key, no `postgres` credential outside migrations.
5. Least privilege per role; no `EXECUTE` for `PUBLIC`; every function granted by name.
6. Append-only audit; nothing sensitive is read without a log entry.
7. A migration that has been applied is never edited.

## 2. Actors and authentication

| Actor | Method | State |
|---|---|---|
| Candidate | SMS OTP → access token (15 min) + rotating refresh token with reuse detection | Built, PGlite-tested **[R]** |
| Company staff | Email + password (hash method undecided) | **Not built** |
| Admin / senior admin | Email + password + TOTP | **Not built** |
| Anonymous via SMS link | Random token, only its hash stored, no personal data in the URL | DB functions exist (offers) **[R]** |
| System | Queue, cron, signed webhooks | Not built |

One authentication system. **No Supabase Auth** (brief §2; the browser never talks to the database).

Token rules to implement (S11, S17 are open): require `exp`, `iss`, `aud`; separate audience per actor type; add `kid` and a documented rotation procedure; short access TTL. HS256 with a single shared secret is acceptable only while one service signs and verifies; if the web app ever needs to verify, move to asymmetric keys.

Browser sessions: `HttpOnly`, `Secure`, `SameSite` cookies set by the web app; Origin check on state-changing requests; no tokens in `localStorage`. Real client IP is forwarded from the web Worker over the service binding and trusted from nowhere else; otherwise per-IP OTP limits are spoofable **[R]**.

Staff and admin login additionally need: failed-login limits and lockout, no account enumeration, password hashing chosen **by testing on the target runtime** (native Argon2 add-ons do not load on Workers) **[R]**, TOTP secrets encrypted, credentials in new tables closed to `app_user` and reached only through functions (the pattern `005` uses).

## 3. Authorization: three layers, all required

1. **API role gate** from `x-roles` in OpenAPI.
2. **Membership check in the same transaction.** For staff: `app.current_staff_role()` must return a role (read from `staff_users`, not from the token). For admins: an active-account check that **does not exist yet**: today `actor_kind='admin'` is set from the token alone **[V]**. Department managers are further limited to assigned jobs.
3. **Database:** RLS (`ENABLE` + `FORCE`), column and table grants, constraints, triggers, `SECURITY DEFINER` functions.

## 4. Database roles

| Role | Purpose | Notes |
|---|---|---|
| migration owner | Owns objects and `SECURITY DEFINER` functions | Needs `BYPASSRLS`. **[U]** confirm on Supabase. Used only by the migration runner. |
| `app_user` | The API's authority | `NOLOGIN` in `schema.sql` **[V]**; the API connects through a **login role that is a member of it** (new, e.g. `app_api`). No `BYPASSRLS`, not superuser (test S5). |
| `app_jobs` | Scheduled jobs | No table privileges; may run named purge/escalation functions only. |
| (Supabase) `anon`, `authenticated`, `service_role`, `postgres` | Platform roles | Data API is **disabled** for this project; schema `app` is never exposed; `service_role` never leaves Supabase. |

Supabase-specific checks before trusting any result (all **[U]**): default privileges Supabase grants on `public`; whether S3 (no `CREATE` on `public`/`app` for the app role) still holds; where `citext`/`pgcrypto` are installed relative to the fixed `search_path = app, public, pg_temp`; `ALTER DEFAULT PRIVILEGES … REVOKE EXECUTE … FROM PUBLIC` effect on later functions.

## 5. Row-level security rules for all new database code **[R: security.md, confirmed by 006 behaviour]**

- Every table in `app`: `ENABLE` and `FORCE ROW LEVEL SECURITY`.
- Separate policy per command. A `FOR ALL` policy without a write check lets every reader write, and `DELETE` ignores the write check. **[V]** This was the cause of S1, S2, S13.
- A tenant child references its parent **with** `company_id`.
- `SECURITY DEFINER`: `SET search_path = app, public, pg_temp`, checks permission itself, granted by name, passes test S4.
- Never `SELECT *` from `candidates`; new columns there need an explicit `GRANT SELECT`.

## 6. Findings and status

| ID | Finding | Status |
|---|---|---|
| S1, S2, S13 | Company changes/deletes applicant, deletes profile facts | **[V]** exploitable on the original schema; closed by `006` in PGlite |
| S3, S5, S6, S7 | Admin table writable; self-shortlisting; phone read before shortlist; recruiter→owner | **[V]** same |
| S4, S8–S10, S14–S16 | Cross-company references, audit forgery, un-tenanted tables, appeals/deletion writes, dept-manager scope, reporter visible, company-created applications | **[R]**; `006` suite (121 checks) passes **[V]** |
| S11 | Token without `exp` accepted | **Open.** Server change |
| S12 | SQL access as `app_user` can claim any actor | By design. Parameterised SQL only; lint rule against string-built SQL; credentials held by the API only |
| S17 | Single HS256 secret, no `kid` | **Open** |
| S18 | `ConsoleSmsSender` prints OTP codes | Guarded for `NODE_ENV=production` only. **Preview must also refuse it.** |
| S19 | `006` never run on real PostgreSQL/Supabase | **Open. Blocks Phase 2.** |
| S20 | Plain-text credential files on Desktop | **Action for owner:** rotate and remove. I did not open them. |
| S21 | Shared Supabase/Cloudflare accounts with a live system | See `ENVIRONMENT-STRATEGY.md` |
| S22 | CV file contains the phone number | Decide how the original file is served before building file routes |

Still open from the earlier audit's list **[R]**: company deleting applications and jobs also deletes history (needs a product decision on deletion); a candidate can change their phone without a new code (needs a change-phone flow); `SECURITY DEFINER` functions do not apply the department-manager scope (review with post-hire routes); an application may name another company's campaign (check when attribution is built).

## 7. Data protection and privacy

- **Consent:** per purpose and scope, version of the text stored; in multi-apply, consent text and privacy-policy version stored **per application** (v5 rules). Withdrawal is final; a talent-pool withdrawal removes the entry immediately (T7). Tables `consents`, `appeals`, `deletion_requests` are never deleted from.
- **Contact data:** `app_user` cannot read phone/email columns directly; reads go through logged functions (`unlock_contact`, `my_contact`, `admin_candidate_contact`, `notification_contact`) **[R: 006]**.
- **Files:** private R2 buckets, encrypted, MIME and size limits (10 MB; PDF, DOCX, image), short-lived signed URLs (5 min for recordings), every open logged (`recording_access_log`, `employee_document_access_log`), malware scanning decision open. Company registration documents are personal data of the owner (`LEGAL-CHECKLIST.md`).
- **Retention:** values live in `platform_settings` and are **not legally confirmed**: 90 days after subscription end, 6/24 months for talent pool, recordings per `delete_recordings_after`.
- **Cross-border transfer:** open legal blocker (U-02). Until answered: synthetic data only everywhere outside local; AI providers receive the minimum and de-identified text; store provider name and processing country per purpose.
- **No sale or sharing** of candidate data or ratings with any party (Law 151/2020 statement in the v5 rules).

## 8. AI-specific controls

CV text is **untrusted input** (prompt injection): the model has no tools, writes only to `match_results` and `requirement_checks` via a narrow function, and cannot change application status (DB trigger refuses rejection without a staff actor and a reason, T5). Store `model_version` and `prompt_version` with every result; release a prompt or model change only after the fixed test set (50 real CVs, HR-labelled) shows no unreviewed drift; test for bias on gender, age, name and photo (GAPS #14).

## 9. Application hardening checklist (API and web)

Security headers, strict CORS allow-list, request size limits, rate limits on OTP, login, report and public routes, Turnstile on OTP and lead forms, SMS spend cap, signed and idempotent webhooks, idempotency keys on apply/payment, structured logs with redaction (phones, emails, OTP, tokens, document names), request IDs, no stack traces in responses, dependency audit in CI, secrets only in Wrangler/GitHub secrets, `.env.example` only in git.

## 10. Required security tests (must pass before Phase 3 starts)

| Area | Tests |
|---|---|
| Existing SQL suites on **real PostgreSQL** (17, and 16 as the specs state) | T1–T10, P1–P4, S1–S5, H1–H18, I1–I11, growth Q…G7, hardening 121 |
| Context | S1/S2 context fail-closed and no leak across requests, including with a connection pool |
| API T-API-1 | Company A token + company B `company_id` in body/query/header → acts as A or 404 |
| API | Expired, missing-`exp`, wrong-`aud`, wrong-`iss` token → 401; candidate token on staff route → 403; staff of A reading B's job/application → 404; staff role changed in DB takes effect on the next request |
| Role | App login role has no `BYPASSRLS`, no superuser, cannot create objects in `public`/`app` |
| Audit | UPDATE/DELETE on `audit_log` fails for every role but none exists to allow it |
| Privacy | Contact opens only from shortlist and is logged; withdrawn consent blocks the dependent action |
| Quota | 5 per week, Cairo-time rollover, no charge on failure, idempotent retry |
| Frontend | No `%` match number on any candidate route |
| Supabase Preview | Data API returns nothing for `app`; `anon` key cannot read any table |
