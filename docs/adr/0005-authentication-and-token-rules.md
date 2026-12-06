# ADR-0005: Own OTP sign-in and JWT access tokens, hardened, default deny

Status: **Accepted, implemented** · 2026-12-06 · Brief fixed OTP + JWT (TD-07). Token hardening (TD-08) follows DR-19 ("HS256 with `kid` and rotation now"), which the owner has **not explicitly confirmed**; it is the default and is cheap to change.

## Context

The brief keeps the documented custom sign-in (phone code, short-lived access token, rotating refresh token) instead of Supabase Auth (ADR-0003). The earlier backend issued tokens with no expiry, issuer or audience.

## Decision

- **Sign-in by one-time code.** Codes are stored only as peppered hashes (HMAC-SHA-256), the caller's IP only as a peppered hash, and repeated wrong codes lock the phone for a while (429 `otp_locked`). Refresh tokens are random, stored only as hashes, and rotated.
- **Access tokens** are signed with `jose`, HS256, and carry `sub`, `iat`, `exp` (required), `iss`, `aud` and a `kid` header. Verification pins the algorithm, issuer and audience and rejects any token without `exp`. A **key ring** (`JWT_SECRET` plus previous keys by `kid`) lets a key rotate without signing everyone out.
- **Default deny.** Every route under `/v1` needs a valid token unless it is in the `PUBLIC_ROUTES` list in `app.ts`. Test `A13` and the contract test (C2) compare that list with the OpenAPI `security: []` entries, so a new route cannot become public by accident.
- **No real SMS in Preview.** `SMS_PROVIDER` is `console` (local only) or `disabled` (never in production). A real provider is a later decision.
- Secrets (`JWT_SECRET`, `OTP_PEPPER`, the database password) are Worker secrets or gitignored local files, never in git; CI scans tracked files for them.

## Evidence

- **[V]** `jwt.test.ts`, `auth.test.ts`, `api.test.ts` (A-series) and `env.test.ts` cover (J1–J13) missing or past expiry, missing or wrong issuer and audience, missing or unknown `kid`, a different algorithm, a wrong secret, rotation, the default-deny list and the SMS-provider rules.
- **[V]** The deployed Preview rejects a request without a token with 401 problem+json, and answers the OTP request without sending anything (`disabled`).
- **Not built or decided:** staff and admin sign-in (same design, later), password hashing on Workers (TD-23, timing not measured), the real SMS provider, and asymmetric signing, which is only needed if another service must verify tokens.

## Consequences

One shared secret signs and verifies, so the API is the only verifier. If the web app ever has to verify tokens on its own, move to asymmetric keys (the `kid` ring is the migration path).

## Exit

Switch to asymmetric signing, or to a hosted identity provider, with a new ADR. The owner can confirm or replace HS256 at any time (DR-19).
