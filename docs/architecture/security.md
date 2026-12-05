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

## Hardening plan: migration 006

Approved to be done before feature work. **Not written yet.** Every item starts with a test that fails today. All existing suites and API tests must stay green.

| Finding | Change | Care needed |
|---|---|---|
| S1, S2 company changes or deletes an applicant | Split `candidates` policy: linked companies read; only the candidate or admin updates; deletion by admin only | OTP functions create candidates and must keep working |
| S13 company deletes facts and CV records | Same split on `profile_facts` and `candidate_files` | Candidate must still manage their own |
| S3 app role writes admin tables | RLS on `admin_users` and `admin_actions`, admin only | Future admin login reads through a function |
| S4 cross-company references | Composite foreign keys including `company_id` | 52 single-column keys to review; some `company_id` columns are nullable |
| S5 candidate changes own stage | Trigger: a candidate may only submit or withdraw | Offer response by link must keep working |
| S6 phone visible before shortlisting | Remove direct column access for contact data; reveal through a logged function | Affects the candidate's own profile reads; design first |
| S7 staff self-promotion | Only an active owner changes roles | Seeding and invitations |
| S8 forged audit entries | Insert check: company and actor type must match the context | Definer functions and anonymous events |
| S9 no RLS on three tables | Enable with suitable policies | `notifications` is read by recipients and senders |
| S10 appeals and deletion requests | Per-command policies and allowed transitions | Resolution by company and admin |
| S14 department manager scope | Policies using `staff_job_access` | Cost on applicant lists; measure |

Finding numbers refer to the [audit](../audit/PHASE-0-AUDIT.md). S11 (token claims) is fixed in the API.

S12 stays by design: the database trusts the context the server sets. It is protected by parameterised SQL only, no string-built queries, a lint rule against raw interpolation, and database credentials held by the API alone.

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
