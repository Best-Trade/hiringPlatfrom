# Security

## Actors and authentication

| Actor | Method | State |
|---|---|---|
| Candidate | SMS code, then access token (15 minutes) and rotating refresh token | Built |
| Company staff | Email and password | To build, on the same token design |
| Admin | Email, password and TOTP | To build |
| Anonymous with SMS link | Random link token; only its hash is stored | Database functions exist for offers |
| System | Queue, cron, signed webhooks | To build |

There is **one** authentication system. Staff and admin login extend the existing one (D-04). Design points for that work:

- Credentials and staff refresh tokens go in new tables closed to `app_user`, reached only through functions, as `005` does. `auth_refresh_tokens` is candidate-only today.
- Password hashing must be chosen by testing on the target runtime; native add-ons do not load on Workers.
- Failed-login limits and lockout; no account enumeration.

**Token rules:** require `exp`, `iss` and `aud` (today a token without expiry is accepted); separate audience per actor type; the signing secret is rotatable.

**Browser sessions:** `HttpOnly`, `Secure`, `SameSite` cookies set by the web app; origin check on state-changing requests; no tokens in browser storage.

**Client address:** the per-IP limit on SMS codes must use the real client address, passed from the web Worker over the service binding and trusted from nowhere else.

## Authorization

Three layers, all required:

1. **API role gate** following `x-roles` in OpenAPI.
2. **Membership check in the same transaction.** A token proves who someone was when it was issued. For staff, `app.current_staff_role()` must return a role; for admins, an equivalent check that the account is active. A department manager is additionally limited to assigned jobs.
3. **Database:** RLS, column and table grants, constraints, security functions.

Hiding a button is not authorization.

## Rules for new database code

- Tables in `app` get `ENABLE` and `FORCE ROW LEVEL SECURITY`.
- Write separate policies per command. A `FOR ALL` policy without a write check lets every reader write, and `DELETE` ignores the write check.
- A tenant child must reference its parent together with `company_id`.
- `SECURITY DEFINER` functions pin `search_path = app, public, pg_temp`, check permission themselves, and are granted by name. No `EXECUTE` for `PUBLIC`.
- An applied migration is never edited.

## Hardening: migration 006

[`20261205000006_security_hardening.sql`](../../supabase/migrations/20261205000006_security_hardening.sql), tested by [`security_hardening_test.sql`](../../supabase/tests/security_hardening_test.sql).

**State:** written and tested on PGlite only. **Not applied to any database**, and not yet run on real PostgreSQL or Supabase. It requires `001` to `005`, including `003`.

| Finding | What the database now enforces |
|---|---|
| S1, S2 | Linked companies only read a candidate; the candidate or an admin updates; only an admin inserts or deletes |
| S3 | `admin_users` and `admin_actions` are admin only |
| S4 | Composite keys including `company_id` on 48 references; a voice recording consent must be the same candidate's, for the same job |
| S5 | A candidate edits a draft, submits it, or withdraws an open application |
| S6 | `app_user` cannot read a candidate's phone or email columns. The candidate uses `my_contact()`; the owner or recruiter uses `unlock_contact()` from the shortlist onwards, logged and visible to the candidate; admins use `admin_candidate_contact()`, logged; the message sender uses `notification_contact()` |
| S7 | Only the company owner changes the team and job assignments; staff edit their own name and phone |
| S8 | Audit rows carry the writer's own actor type, identifier and company |
| S9 | `notifications`, `campaigns` and `referral_codes` are tenant scoped |
| S10 | Appeals and deletion requests have per-command rules; a company resolves in its own name and cannot reopen |
| S13 | Same split as S1 on `profile_facts` and `candidate_files` |
| S14 | A department manager sees assigned jobs and their applicants, the employees they manage, and no offers, talent pool or appeals |
| S15 (new) | The company cannot see in its audit log who reported it (rule T-R5) |
| S16 (new) | A company cannot create an application, move one to another candidate or job, or touch a draft. Before, it could move one to any candidate and read their name and phone |

Direct writes are checked by triggers; `SECURITY DEFINER` functions are not, because they check permission themselves.

Finding numbers S1 to S14 refer to the [audit](../audit/PHASE-0-AUDIT.md). S12 stays by design: the database trusts the context the server sets. It is protected by parameterised SQL only, no string-built queries, a lint rule against raw interpolation, and database credentials held by the API alone.

Measured on PGlite with 5,000 applications, the applicant list took 17 ms before; after, 18 ms for a recruiter and 20 ms for a department manager. This is indicative only.

### Phase 2 (migrations 011 to 017)

| Rule | How it is enforced | Tests |
|---|---|---|
| Staff and admin passwords | PBKDF2-SHA256, 100,000 iterations (the Workers ceiling), PHC strings in `staff_credentials` / `admin_credentials`, closed to every API role | `staff_admin_credentials_test.sql`, `auth-primitives.test.ts` |
| Lockout and no enumeration | 5 failures in 15 minutes lock for 15 minutes; one answer and the same timing for unknown, wrong, locked and disabled | `staff_admin_auth_test.sql`, `staff-auth.test.ts` |
| Admin second factor | TOTP (RFC 6238), secret encrypted with `TOTP_ENC_KEY`, each code accepted once | same |
| Refresh rotation | Staff and admin tokens rotate; replaying a rotated token revokes the family | same |
| Disabled accounts stop at once | `withSession` checks active membership (staff) or an active admin row on every request; `app.is_admin()` requires an active `admin_users` row | `staff-auth.test.ts` SL6, `security_phase2_test.sql` PRM7 to PRM10 |
| Tenant isolation of Phase 2 tables | RLS and composite foreign keys on salary exception requests, absences and the consent record; idempotency keys are per candidate | `security_phase2_test.sql` ISO1 to ISO17 |
| Audit log append-only | Not granted to any API role, and since 017 refused for every role, the table owner included, by triggers enabled ALWAYS | `security_phase2_test.sql` AUD1 to AUD6 |
| Catalog rules | No `SECURITY DEFINER` function executable by PUBLIC or without a pinned `search_path`; tables without forced RLS are read-only; the cron role cannot act as a user | `security_phase2_test.sql` CAT1 to CAT7 |

### Still open

| Item | Needed |
|---|---|
| S11: a token without expiry is accepted | Server change |
| A company can delete applications and jobs, which also deletes their history | Product decision on deletion |
| A candidate can change their own phone number without a new code, and it stays marked verified | A change-phone flow |
| `SECURITY DEFINER` functions do not apply the department manager's scope, for example opening a non-sensitive employee document by identifier | Review with the post-hire routes |
| An application can name another company's campaign | Check when attribution is built |
| A CV file usually contains the phone number, and a linked company can see the file record before the shortlist | Decide how the original file is served before the file routes are built |

### For the API

- Refused writes raise `42501`, which already maps to `forbidden`. `recording_consent_mismatch` needs a code mapping when the voice interview routes are built.
- A candidate cannot read `audit_log`, so inserts there must not use `RETURNING`.
- Never `SELECT *` from `candidates`. A new column there needs its own `GRANT SELECT`, or the application cannot read it.
- `unlock_contact()` raises `contact_locked` (409 in the specification) and `application_not_found`; both need code mappings with the contact route.
- The staff request cannot read the candidate's number. SMS is sent from a `system` context that resolves it from the notification row.

Product changes from the 5 December decisions go in a separate migration `007`.

## Secrets

- Never in git, logs or frontend bundles. Only `.env.example` files are committed.
- Separate values per environment. Cloudflare secrets for deployed Workers.
- Expected: database connection (through Hyperdrive), token signing secret, OTP pepper, provider keys, webhook secrets.
- The current server refuses to start without a 32-character secret and pepper, and refuses production while the SMS sender only prints codes. Keep both guards.

## Abuse and privacy

- Rate limits on public, login and report routes; a bot challenge on SMS requests; a spending cap with the SMS provider.
- Webhooks verify signatures and are idempotent.
- Every status change, decision and opening of sensitive data is logged (G7).
- Retention periods come from `platform_settings` and need legal confirmation.
- Licensing and cross-border transfer questions are open and can block launch.
