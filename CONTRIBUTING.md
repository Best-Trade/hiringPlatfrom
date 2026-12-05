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

## Source of truth

`docs/product/source`, `specs/openapi` and the existing SQL. When they disagree with each other or with the architecture, record it and ask before building.
