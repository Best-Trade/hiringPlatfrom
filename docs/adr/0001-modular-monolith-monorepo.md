# ADR-0001: Modular monolith in a pnpm and Turborepo monorepo, strict TypeScript

Status: **Accepted** · 2026-12-06 · Fixed by the project brief (TD-01, TD-02, TD-03)

## Context

A small team builds one product. Splitting it into services early costs deployment, versioning and debugging effort that nothing here needs.

## Decision

One repository, one deployable API, one web app. Code is split into modules with one-way dependencies (`docs/architecture/modules.md`), not into services. The workspace uses **pnpm** (pinned in `package.json`) and **Turborepo**. TypeScript is `strict` everywhere; `any` needs a comment saying why. Shared packages exist only when two consumers exist (today: `@hiring/config`, `@hiring/contracts`).

## Evidence

- **[V]** `pnpm check` runs the same steps locally and in CI (format, migration hashes, SQL safety scan, secret scan, lint, typecheck, tests, build) across `apps/api`, `apps/web`, `packages/config` and `packages/contracts`.
- Node 22 and pnpm 11 are pinned; pnpm 12 did not start under the corepack shipped with Node 22.21.0 (`docs/architecture/decisions.md` D-11). TypeScript stays on 5.9 because the lint tooling does not support newer (D-12).

## Consequences

One build, one version of everything, one place to read. A module that grows large must still be split by a boundary, not by a network.

## Exit

Extract a module into its own service only for a measured reason (scale, team ownership, a runtime that cannot host it) and record it as a new ADR.
