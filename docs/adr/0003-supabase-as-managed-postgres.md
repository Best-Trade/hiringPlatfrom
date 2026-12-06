# ADR-0003: Supabase as managed PostgreSQL only; least-privilege roles; Data API off

Status: **Accepted, implemented** · 2026-12-06 · Fixed by the brief (TD-06); the role design is TD-27 and `docs/phase-0/SECURITY-ARCHITECTURE.md`

## Context

The brief picks Supabase. Its other products (Auth, the REST Data API, `service_role`) would create a second way into the data, outside our access rules.

## Decision

Supabase is used **only as hosted PostgreSQL**. No Supabase Auth, no `service_role` at runtime, and the **Data API is turned off**. Access rules live in the database as row-level security and are tested there (ADR-0011).

Three roles:

- `app_user` and `app_jobs`: group roles that cannot log in. `app_user` holds the table grants and row-level security applies to it; `app_jobs` may only run named job functions.
- `app_api`: the **only login the API uses**. It is a member of `app_user`, with no superuser, no `BYPASSRLS`, no `CREATEDB`/`CREATEROLE`, and `search_path = app, public` set on the role. It has no password in git: the script `supabase/roles/app_api.sql` creates it without one.

Extensions live in schema `public` (hosted Supabase puts them in `extensions`; migration `20261201000000_extensions_in_public` moves them so `digest()` resolves).

## Evidence

- **[V]** `supabase/tests/role_audit_test.sql` (seven checks) passes on local PostgreSQL 16 and 17 in CI, and on the Preview database `hiringplatform-dev`: no administrative attributes, `app_api` inherits `app_user` only, every table in `app` has RLS except six named read-only reference tables, roles own nothing and cannot create objects, `PUBLIC` has no table grants, every `SECURITY DEFINER` function pins `search_path`.
- **[V]** Without the role-level `search_path`, `INSERT INTO job_requirements` fails (a trigger uses unqualified names); with it the cross-company foreign key correctly blocks finding S4 (TD-27).
- The hosted audit needed a Supabase-specific allowance: `postgres` is automatically a member of every role it creates.

## Consequences

The database can be moved to any PostgreSQL host; nothing here depends on Supabase features. The owner sets the `app_api` password; no tool or document stores it. The Data API stays off, checked by hand in the dashboard until a CI check exists (acceptance 7 is not yet automated).

## Exit

Plain PostgreSQL with the same roles. The migrations use no Supabase-only objects.
