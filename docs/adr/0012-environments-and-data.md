# ADR-0012: Environments: Local, Preview, Production; synthetic data only; public repository

Status: **Accepted** · 2026-12-06 · Owner decisions RD-11, RD-12 and DR-08; the repository stays public by the owner's choice

## Context

Real personal data may not be transferred abroad until the legal blocker is resolved (Law 151/2020). Another live system (Aladdin) exists in the connected accounts and must never be touched.

## Decision

- **Three environments.** **Local** (Docker PostgreSQL, `docs/LOCAL-DEVELOPMENT.md`), **Preview** (Cloudflare Worker `hiring-api-preview` + Hyperdrive + Supabase project `hiringplatform-dev`), **Production** (does not exist; a second Supabase project `hiringplatform-prod` exists and is **not to be touched**).
- **Synthetic data only**, in every environment, until the owner says otherwise in writing.
- **Separate accounts**: a Supabase organization and a Cloudflare account used only for this project (DR-08); never reuse Aladdin resources, and never use the connectors that still point at it.
- **The repository is public.** So nothing secret, personal or Aladdin-related is committed; CI runs the secret scan and the actions are pinned by SHA with read-only permissions.
- The Preview database is **reset and rebuilt from the repository's migration chain**, never altered by hand; `db push` is not used there.
- Secrets live in Worker secrets and the owner's password manager. The `app_api` password was generated on the owner's approval and exists only in Supabase and Hyperdrive.

## Evidence

- **[V]** Preview deployed end to end; role audit and the cross-tenant probe pass there (ADR-0003, ADR-0004).
- **[V] Environment marker** (`app.environment_marker`, migration `20261206000008`): Preview's says `preview`, local's `local`, CI's SQL suite sets its own. The API's `/health/ready` requires the marker to equal `APP_ENV`: tested in `health.test.ts` (H5, H6) and live (marker switched to `production` on Preview: the API answered 503, restored: 200).
- **[V] `node scripts/check-preview.mjs`** (`pnpm check:preview`) checks Preview against the repository: marker, all 9 migrations recorded in order with the same statements (a changed file is caught), the role and grant audit, and the API login-role audit. It refuses any project but Preview and names Production as forbidden. It is run by a person: CI has no Supabase login. Migrations 006-core, 007, `extensions_in_public` and the marker were frozen in `migrations.lock.json` when they were applied.
- **Limits of the checks:** the owner cannot `SET ROLE app_api` on Supabase (PostgreSQL 17), so privileges are read from the catalog with `has_*_privilege`; the one behavioural check (no context shows no private rows) runs locally and is covered on Preview by the deployed pooler probe. The real login's password and pooler user cannot be seen from the database; `/health/ready` proves they connect. The SQL suites are not guarded by the marker: the runner only takes a Docker container name, so it cannot reach a shared database.
- **Open:** the owner pasted the `postgres` owner password into chat once; it must be **rotated** (Supabase dashboard, Reset database password).

## Consequences

Anything that could hold real data (uploads, SMS, exports) waits for the legal decision. A later move to a Production account needs a new ADR.

## Exit

Production is created only after the owner's explicit decision on data location and the legal basis.
