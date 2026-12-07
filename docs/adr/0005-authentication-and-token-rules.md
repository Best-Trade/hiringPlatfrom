# ADR-0005: Own OTP sign-in and JWT access tokens, hardened, default deny

Status: **Accepted, implemented** · 2026-12-06 · Brief fixed OTP + JWT (TD-07). Token hardening (TD-08) follows DR-19 ("HS256 with `kid` and rotation now"), which the owner has **not explicitly confirmed**; it is the default and is cheap to change.

## Context

The brief keeps the documented custom sign-in (phone code, short-lived access token, rotating refresh token) instead of Supabase Auth (ADR-0003). The earlier backend issued tokens with no expiry, issuer or audience.

## Decision

- **Sign-in by one-time code.** Codes are stored only as peppered hashes (HMAC-SHA-256), the caller's IP only as a peppered hash, and repeated wrong codes lock the phone for a while (429 `otp_locked`). Refresh tokens are random, stored only as hashes, and rotated.
- **Access tokens** are signed with `jose`, HS256, and carry `sub`, `iat`, `exp` (required), `iss`, `aud` and a `kid` header. Verification pins the algorithm, issuer and audience and rejects any token without `exp`. A **key ring** (`JWT_SECRET` plus previous keys by `kid`) lets a key rotate without signing everyone out.
- **Default deny.** Every route under `/v1` needs a valid token unless it is in the `PUBLIC_ROUTES` list in `app.ts`. Test `A13` and the contract test (C2) compare that list with the OpenAPI `security: []` entries, so a new route cannot become public by accident.
- **SMS behind an interface.** `SmsSender` has three implementations: `console` (local only), `disabled` (Preview; never in production) and `twilio` (Twilio Programmable Messaging over `fetch`, so it runs on Node and Workers). Production refuses to start without a real provider. Another provider is one class in `auth/sms.ts` and one value of `SMS_PROVIDER`. Twilio is the first adapter, pending the owner's choice of provider.
- **Staff and admin sign-in** (`POST /auth/staff/login`, migrations 015 and 016). Email and password; passwords are PBKDF2-HMAC-SHA256 through WebCrypto at 100,000 iterations (the most Workers allows), stored as PHC strings so the count can rise later. Admins also need a TOTP code (RFC 6238, SHA-1, 30 s, ±1 step); the secret is encrypted with AES-256-GCM under `TOTP_ENC_KEY`, and the database keeps the last accepted step so a code works once. Five failures in 15 minutes lock the account for 15 minutes. An unknown email, a wrong password, a disabled and a locked account all get the same `invalid_credentials`, and an unknown email still runs a dummy hash so timing does not reveal it.
- **One audience per actor type.** Candidate tokens use `JWT_AUDIENCE`, staff `JWT_AUDIENCE:staff`, admins `JWT_AUDIENCE:admin`; verification requires the audience to match the token's `actor_kind`.
- **Refresh rotation for everyone.** Staff and admin refresh tokens rotate like candidate ones (14 days for staff, 12 hours for admins); replaying a rotated token revokes the whole family.
- **Membership checked on every request.** In the same transaction as the request, a staff token must still name an active member of that company and an admin token an active admin (`withSession`); otherwise 401 `session_revoked`, so disabling an account takes effect at once, not when the access token expires.
- Secrets (`JWT_SECRET`, `OTP_PEPPER`, the database password) are Worker secrets or gitignored local files, never in git; CI scans tracked files for them.

## Evidence

- **[V]** `jwt.test.ts`, `auth.test.ts`, `api.test.ts` (A-series) and `env.test.ts` cover (J1–J14) missing or past expiry, missing or wrong issuer and audience, missing or unknown `kid`, a different algorithm, a wrong secret, rotation, the per-actor audience, the default-deny list and the SMS-provider rules (E9–E10).
- **[V]** `staff-auth.test.ts` (SL1–SL6, AL1–AL6): staff and admin login, no enumeration, lockout, admin TOTP and replay, refresh rotation and reuse, logout, and a disabled account cut off mid-session. `auth-primitives.test.ts`: RFC 6238 vectors, TOTP encryption, password hashing and the Twilio adapter with a mocked `fetch`. SQL suites `staff_admin_credentials_test.sql` and `staff_admin_auth_test.sql` cover the same rules inside the database.
- **[V]** The deployed Preview rejects a request without a token with 401 problem+json, and answers the OTP request without sending anything (`disabled`).
- **Not built or decided:** the owner's choice of SMS provider (Twilio is built; no contract yet), the screens and the admin flow to enrol TOTP and set passwords (credentials are provisioned by an operator for now), the timing of 100,000 PBKDF2 iterations on the deployed Worker (TD-23), and asymmetric signing, which is only needed if another service must verify tokens.

## Consequences

One shared secret signs and verifies, so the API is the only verifier. If the web app ever has to verify tokens on its own, move to asymmetric keys (the `kid` ring is the migration path).

## Exit

Switch to asymmetric signing, or to a hosted identity provider, with a new ADR. The owner can confirm or replace HS256 at any time (DR-19).
