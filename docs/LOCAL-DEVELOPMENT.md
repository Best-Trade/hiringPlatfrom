# Local development

How to run everything on your own machine, from a clean clone. Every command below was run to write this page.

## What runs where

| Piece | How you start it | Address |
|---|---|---|
| Local PostgreSQL 16 (Docker, built from the migrations) | `pnpm db:up` | `127.0.0.1:54317`, database `hiring` |
| API (Hono on Node, reloads on change) | `pnpm dev` | http://127.0.0.1:3000 |
| Web app (Next.js, reloads on change) | `pnpm dev` | http://127.0.0.1:3001 |
| API as a Cloudflare Worker (workerd, to test what Preview runs) | `pnpm --filter recruit-server dev:worker` | http://127.0.0.1:8788 |
| Web app for the browser tests | started by the test itself | http://127.0.0.1:3100 |

The web app does not call the API yet. They run side by side.

## What you need installed

| Tool | Version | Check | Used for |
|---|---|---|---|
| Node | 22.13 or newer (`.nvmrc` says 22.21.0) | `node -v` | everything |
| pnpm | 11.29.0 (pinned in `package.json`) | `pnpm -v` | everything |
| Docker | any recent | `docker ps` | the local database and the SQL suites |
| Google Chrome | any recent | | the browser smoke test (no browser is downloaded) |
| Git Bash (Windows) | | `bash --version` | `pnpm db:*` and `pnpm test:sql` run bash scripts |

**Windows.** The default `node` may be an old one. In the PowerShell session you work in, put Node 22 first, without changing the machine default:

```powershell
$env:PATH = "$env:LOCALAPPDATA\nvm\v22.21.0;$env:PATH"
```

Node 20 stops pnpm with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING`: the session is not on Node 22.

**pnpm.** `corepack enable` (once per Node installation) gives you the pinned version. If it fails with `EPERM`, install pnpm 11.29.0 another way (for example `npm install -g pnpm@11.29.0`) and make sure it is the first `pnpm` on your `PATH`.

## First run

From the repository root:

```sh
pnpm install --frozen-lockfile   # dependencies
pnpm setup:env                   # creates apps/api/.env.local and .dev.vars with fresh random secrets
pnpm db:up                       # starts PostgreSQL in Docker and builds the database from supabase/migrations (about 15 s)
pnpm dev                         # API on :3000 and web on :3001
```

Check it:

```sh
curl http://127.0.0.1:3000/health/ready      # {"status":"ready"}
curl http://127.0.0.1:3000/v1/plans          # the plans
```

Open http://127.0.0.1:3001 for the web app.

**Signing in as a candidate.** Locally, text messages are printed instead of sent. Ask for a code, read it in the terminal running `pnpm dev` (a line starting `[DEV SMS]`), then verify it:

```sh
curl -X POST -H 'content-type: application/json' -d '{"phone_e164":"+201000000099"}' http://127.0.0.1:3000/v1/auth/otp/request
curl -X POST -H 'content-type: application/json' -d '{"phone_e164":"+201000000099","code":"<the code>"}' http://127.0.0.1:3000/v1/auth/otp/verify
# the answer has access_token; use it as:  -H "authorization: Bearer <access_token>"
curl -H "authorization: Bearer <access_token>" http://127.0.0.1:3000/v1/me/application-quota
```

**Signing in as company staff or a platform admin.** Create the local demo accounts (a company owner, a recruiter and an admin with TOTP), then run the login scenarios against `pnpm dev`:

```sh
pnpm --filter recruit-server dev:seed-auth   # prints the emails, the demo password and the admin's TOTP setup key
pnpm --filter recruit-server dev:try-auth    # 12 scenarios: login, same answer for wrong/unknown, refresh rotation and reuse, admin TOTP, lockout, disabled account, logout
pnpm --filter recruit-server dev:try-jobs    # 11 scenarios: create, review queue, return with a reason, publish, edit back to review, close
pnpm --filter recruit-server dev:totp        # the admin's current 6-digit code, if you try the admin login by hand
```

`dev:seed-auth` refuses any database whose environment marker is not `local`, and running it again resets the passwords and unlocks the accounts.

## Commands

| Command | Does |
|---|---|
| `pnpm dev` | API and web with reload |
| `pnpm check` | **Everything CI runs**: format, migration hashes, destructive-SQL scan, secret scan, lint, typecheck, tests (API, contract), build. Run before every commit |
| `pnpm test` | API and contract tests (PGlite, an in-memory PostgreSQL; no Docker) |
| `pnpm test:sql` | The SQL suites on the **real** PostgreSQL in your Docker container (needs `pnpm db:up`). PGlite passing does not prove the SQL; this does |
| `pnpm --filter @hiring/web test:e2e` | The browser smoke test: 360 px phone and desktop, Arabic RTL, self-hosted font, 44 px touch targets (builds the web app first, about 40 s) |
| `pnpm db:up` / `db:reset` / `db:down` / `db:psql` | Start / rebuild from the migrations / delete / open a psql shell |
| `pnpm setup:env` | Create the local env files (never overwrites) |
| `pnpm test:pool` | Context-isolation test on real PostgreSQL through a pool of one connection (needs `pnpm db:up`; CI runs it on PostgreSQL 17) |
| `pnpm check:web-bundle` | Scans what the built web app sends to browsers for secrets, connection strings and server-only names (run after a build; `pnpm check` includes it) |
| `pnpm check:preview` | Checks the **Preview** database against the repository (marker, migrations recorded, role and grant audits, Data API closed to the public key). Needs the Supabase CLI logged in; read-only in effect. `node scripts/check-preview.mjs --local` runs the same checks on your Docker database |
| `pnpm format` | Prettier, writes |
| `pnpm --filter recruit-server dev:worker` | Run the API as a Worker under `wrangler dev` |

## How the web app reaches the API

The web server (not the browser) calls the API. Under `pnpm dev` it uses http://127.0.0.1:3000 without any setting. To point it elsewhere (for example the Preview API) set `API_URL` in `apps/web/.env.local` (see `apps/web/.env.example`). On Cloudflare the service binding `API` is used instead. The jobs page shows what the API's `GET /v1/public/jobs` returns, so seed a published job locally to see one; with none it shows the empty state, and with the API down it shows the error state.

## Environment variables (API)

`pnpm setup:env` fills these from `apps/api/.env.example` into `apps/api/.env.local`. The API refuses to start, and says which variable, if one is missing or malformed. Error messages never print a value.

| Variable | Meaning | Local value |
|---|---|---|
| `APP_ENV` | `local`, `preview` or `production` | `local` |
| `DATABASE_URL` | PostgreSQL address. Must be the **`app_api`** login, never the owner | `postgresql://app_api:local-only@127.0.0.1:54317/hiring` |
| `JWT_SECRET` | Signs access tokens, 32+ characters | random, from `setup:env` |
| `OTP_PEPPER` | Hashes one-time codes, 32+ characters, **different** from `JWT_SECRET` | random, from `setup:env` |
| `JWT_KID`, `JWT_ISSUER`, `JWT_AUDIENCE` | Token header and claims | defaults in the template |
| `SMS_PROVIDER` | `console` prints codes (allowed only when `APP_ENV=local`); `disabled` sends nothing (local and preview, never production) | `console` |
| `WEB_BASE_URL` | The web app's origin for SMS links (interview invitation, absence reply). No trailing slash; https outside local; required in production | `http://localhost:3001` |
| `PORT`, `TRUST_PROXY` | Listen port; `1` only behind a trusted proxy | `3000`, `0` |

The Worker reads `JWT_SECRET` and `OTP_PEPPER` from `apps/api/.dev.vars`, its other settings from `wrangler.jsonc`, and its database from `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` (and `..._HYPERDRIVE_CRON` for the scheduled jobs; both are in `.env.example`). All three files are ignored by git.

## The database

`pnpm db:up` runs `postgres:16` in a container named `hiring-local-pg`, applies every file in `supabase/migrations` in order, creates the `app_api` login (`supabase/roles/app_api.sql`) and gives it the throwaway local password `local-only`. Roles: `app_user` and `app_jobs` are group roles that cannot log in; `app_api` logs in and inherits `app_user`. It has no `BYPASSRLS`, so row-level security applies to everything the API does.

- It is safe to run `db:up` again: an existing database is left alone. `pnpm db:reset` rebuilds it; `pnpm db:down` deletes the container and its data.
- **Never edit a migration that exists.** Add a new file with a later timestamp. Migrations `001`-`005` are protected by a hash check (`pnpm check:migrations`). Every access rule needs a test in `supabase/tests`.
- Use `LOCAL_DB_PORT=54320 pnpm db:up` (and the same value in `DATABASE_URL`) if 54317 is taken, or `PG_VERSION=17` to try PostgreSQL 17. CI runs the SQL suites on 16 and 17.
- `supabase/tests/role_audit_test.sql` checks the roles, grants and row-level security. It reads the catalog only and runs with the other suites.

## How the pieces are checked

- **Unit and API tests** (`apps/api/test`) run against PGlite and need no setup. `contract.test.ts` checks that every route the API serves is in `specs/openapi`, that public routes match the spec, and that real responses have the shapes the spec promises. **The spec is the source of truth**: change the spec first when a contract changes.
- **SQL suites** run on real PostgreSQL, each on an empty database.
- **Browser smoke test** (`apps/web/e2e`) uses the Chrome already on your machine.
- **Logs** are one JSON line per request with a `request_id` (also returned as the `x-request-id` header). Phones, emails, one-time codes, tokens and connection strings are removed before anything is written (`apps/api/src/logging.ts`). Personal data never goes in a URL: Cloudflare records the raw URL of every request, and we cannot redact that.

## Shared environments: read before touching anything

Local work needs nothing from them. The rules:

- **Preview** exists: the Worker `hiring-api-preview` on Cloudflare, a Hyperdrive config with caching off, and the Supabase project `hiringplatform-dev` with the `app_api` login and the Data API turned off. It holds **synthetic data only**.
- **Production does not exist.** Do not create it. A second Supabase project named `-prod` is empty and untouched: leave it alone.
- **Preview deploys are automatic:** every push to `main` that passes all CI jobs deploys `hiring-api-preview` and `hiring-web-preview` (job `deploy-preview` in `.github/workflows/ci.yml`), checks Hyperdrive caching is off, and probes `/health/live`, `/health/ready`, `/` and `/jobs`. It needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (the account that holds the Preview Workers). It never deploys a database change or anything to Production.
- **Branches:** `main` is the base and deploys Preview. Each phase has exactly one branch, named `phase-N/description` (`phase-1/foundation`, `phase-2/auth-and-hiring-rules`, ...), and all of that phase's work is committed on it. Each finished batch goes to `main` by a pull request from the phase branch. Phase branches are kept as a record, not deleted.
- Deploying, resetting or changing the Preview database needs the owner's approval. Its migration history is exactly the files in `supabase/migrations` (`pnpm check:preview` proves it), so a new migration is applied with `supabase db push --remote` only on the owner's say, after `--dry-run` shows just the new file. Applied migrations are **frozen** in `supabase/migrations.lock.json`: never edit one, add a new migration.
- **Every database has an environment marker** (`app.environment_marker`: local, ci, preview or production), set by whoever sets that database up. The API reports not ready (503) when the marker is missing or names another environment than its `APP_ENV`, so a Preview API cannot serve another environment's data. After pulling this change run `pnpm db:reset` once so your local database gets its marker.
- The repository is **public**. Never commit a secret, a `.env*` or `.dev.vars` file, or real personal data. CI scans for secrets, and the failure is the right outcome.
- These accounts are separate from the other company's systems. Never point this project at their resources.
- The owner decides when something that only exists on a hosted service changes (passwords, secrets, deploys). Say what you need rather than doing it.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING` | Not on Node 22 (see above) |
| `pnpm db:up`: `bash` not found, or Docker errors | Run from Git Bash; start Docker Desktop |
| `Invalid environment: JWT_SECRET: is required` | Run `pnpm setup:env`, or fill the variable in `apps/api/.env.local` |
| `/health/ready` answers 503 | The database is not up or `DATABASE_URL` is wrong. `pnpm db:up`, then check the log line `readiness_failed` in the terminal |
| Port 3000, 3001 or 8788 in use | Another process has it. Stop it, or change `PORT` in `.env.local` |
| `pnpm test:sql`: container not found | Run `pnpm db:up` first |
| Browser test cannot launch Chrome | Install Google Chrome |
| Your database looks wrong after pulling new migrations | `pnpm db:reset` |
| A `*.workers.dev` Preview address times out in the browser (`ERR_CONNECTION_TIMED_OUT`) | Some networks cannot reach the `188.114.96.x` / `188.114.97.x` addresses that many DNS servers return for workers.dev, while `104.18.x` and `172.67.x` work. The Worker is fine. Switch the computer's DNS to Google's (8.8.8.8, 8.8.4.4), use a VPN or mobile data, or from a script use `curl --resolve <host>:443:104.18.2.35`. The owner chose to stay on workers.dev for Preview (2026-12-06); revisit with a custom domain if real users are affected |
| A secret-scan or format check fails in CI | Run `pnpm check` locally; it is the same set |
| `pnpm --filter @hiring/web cf:build` fails on Windows with `EPERM ... symlink` | pnpm links packages with symlinks and Windows refuses them without Developer Mode (Settings, System, For developers). Turn it on, or build in CI or a Linux shell. The Worker build is not needed for everyday work: `pnpm dev` and `pnpm check` run the web app without it |

## Where things are

```
apps/api/            Hono API: src/app.ts (runtime-neutral), src/main.ts (Node), src/worker.ts (Cloudflare)
apps/web/            Next.js web app (Arabic RTL) and its browser tests in e2e/
packages/contracts/  loads specs/openapi and checks responses against it
packages/config/     shared TypeScript and ESLint settings
supabase/            migrations, role script, SQL suites
specs/openapi/       the API contract
scripts/             local database, env setup, repository checks
docs/                architecture, Phase 0 decisions, product source
```

Rules for contributing are in [CONTRIBUTING.md](../CONTRIBUTING.md); database rules in [architecture/security.md](architecture/security.md).
