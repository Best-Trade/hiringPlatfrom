# Hiring platform

Multi-tenant recruitment and talent management SaaS. Arabic (RTL), mobile first, first market Egypt.

Architecture and decisions: [docs/architecture](docs/architecture/README.md). Product specifications: [docs/product/source](docs/product/source/). API contracts: [specs/openapi](specs/openapi/).

## Requirements

- Node 22.13 or newer (`.nvmrc` pins 22.21.0)
- pnpm 11, provided by corepack from the version pinned in `package.json`

On Windows with nvm, use Node 22 in the current PowerShell session without changing the machine default:

```powershell
$env:PATH = "$env:LOCALAPPDATA\nvm\v22.21.0;$env:PATH"
```

Then, once per Node installation:

```sh
corepack enable
```

`corepack enable` adds the `pnpm` command to that Node installation only. If another `pnpm` is found first on your `PATH`, run `corepack pnpm` instead.

On Node 20, `pnpm` stops with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING`. That means the session is not using Node 22.

## Setup

```sh
pnpm install --frozen-lockfile
```

## Commands

Run from the repository root.

| Command | Does |
|---|---|
| `pnpm dev` | Starts the API with reload |
| `pnpm build` | Compiles the API to `apps/api/dist` |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript, no output |
| `pnpm test` | API tests and the SQL suites |
| `pnpm format` / `pnpm format:check` | Prettier |
| `pnpm check` | Format check, lint, type check, tests and build |

Tests use PGlite, an in-memory PostgreSQL. No database server is needed, and passing them does not prove the SQL on real PostgreSQL.

## Local environment

Copy `apps/api/.env.local.example` to `apps/api/.env.local` and fill it in. `pnpm dev` reads it. The file is ignored by git.

`pnpm dev` needs a PostgreSQL database with the migrations applied for any route that reads data. Setting that up is part of Phase 2.

## Layout

```
apps/api/          Fastify backend
packages/config/   shared TypeScript and ESLint settings
supabase/          migrations and SQL tests
specs/openapi/     API contracts
docs/              architecture, audit, product specifications
```

## Rules

See [CONTRIBUTING.md](CONTRIBUTING.md).
