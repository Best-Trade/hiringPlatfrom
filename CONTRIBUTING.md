# Contributing

## Branches

- `main` stays releasable. Work on a branch: `phase-<n>/<topic>`, `feature/<module>-<topic>`, `fix/<topic>`, `security/<topic>`.
- Merge through a reviewed pull request. Never force push or rewrite shared history.

## Commits

- A short imperative summary line, a blank line, then why the change was made.
- One reviewable change per commit.
- Run `pnpm check` before committing.

## Never commit

Secrets, `.env` or `.env.local` files, real personal data.

## Database

- Never edit a migration that exists. Add a new file with a later timestamp.
- Every access rule has a test in `supabase/tests`.
- Applying a migration to a shared or production database needs the owner's approval.
- New rules for database code: [docs/architecture/security.md](docs/architecture/security.md).

## API code (apps/api)

The API is a modular monolith. Each business module lives in `src/modules/<name>/` and owns its tables
([docs/architecture/modules.md](docs/architecture/modules.md)). Inside a module:

| File | Holds | Never holds |
|---|---|---|
| `*.routes.ts` | URL, actor check, parse input, open the session, call the service | SQL, business rules |
| `*.service.ts` | Business rules; a class built per request (`Service.for(tx)`) | SQL, HTTP |
| `*.repository.ts` | SQL only, parameterised; a class that extends `BaseRepository` | Rules, HTTP |
| `presenter.ts` | Row → the JSON shape of the spec | SQL |
| `schemas.ts` | Zod input schemas | |
| `index.ts` | What other modules may use | |

Adding a route:

1. Change `specs/openapi` first.
2. In the route: `requireActor(c, 'staff')`, then `idParam(c)` / `readBody(c, Schema)` / `readQuery(c, Schema)`, then
   `withSession(db, claims, (tx) => Service.for(tx).method(...))`. Public routes also go into `PUBLIC_ROUTES` in `src/app.ts`.
3. Errors: `throw fail('code')`. Add a new code, its status and its Arabic message to `src/http/errors/catalog.ts`; never write
   an Arabic message anywhere else.
4. Shared shapes (schedule, public job card, enums, cursor) are in `src/shared/`; reuse them before writing a new one.
5. Another module is reached only through its `index.ts`, and only if the dependency table allows it.
   `pnpm check:modules` enforces both.

## Source of truth

`docs/product/source`, `specs/openapi` and the existing SQL. When they disagree with each other or with the architecture, record it and ask before building.
