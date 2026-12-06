# Hiring platform

Multi-tenant recruitment and talent management SaaS. Arabic (RTL), mobile first, first market Egypt.

Architecture and decisions: [docs/architecture](docs/architecture/README.md). Product specifications: [docs/product/source](docs/product/source/). API contracts: [specs/openapi](specs/openapi/).

## Getting started

Full guide: **[docs/LOCAL-DEVELOPMENT.md](docs/LOCAL-DEVELOPMENT.md)**. In short, with Node 22, pnpm 11 and Docker:

```sh
pnpm install --frozen-lockfile
pnpm setup:env   # local env files with random secrets
pnpm db:up       # local PostgreSQL built from the migrations
pnpm dev         # API on :3000, web on :3001
```

`pnpm check` runs everything CI runs. Run it before every commit.

## Layout

```
apps/api/          Hono API (Node and Cloudflare Workers)
apps/web/          Next.js web app, Arabic RTL
packages/contracts/ OpenAPI loader and contract checks
packages/config/   shared TypeScript and ESLint settings
supabase/          migrations and SQL tests
specs/openapi/     API contracts
docs/              architecture, decisions, product specifications
```

## Rules

See [CONTRIBUTING.md](CONTRIBUTING.md).
