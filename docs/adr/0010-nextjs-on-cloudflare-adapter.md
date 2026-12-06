# ADR-0010: Next.js on Cloudflare: OpenNext or vinext

Status: **Proposed** · 2026-12-06 · Owner decision **DR-07 is open**; nothing is deployed from `apps/web` yet

## Context

Next.js does not run on Workers by itself; an adapter is needed. Two were tried in Phase 0 on the same toy app.

## Options

| | OpenNext (`@opennextjs/cloudflare` 1.20.20, Next 16.5.0) | vinext 1.4.7 (Vite 8.4.1) |
|---|---|---|
| Phase 0 toy app (Arabic RTL page, API route, middleware redirect, 404) | 6 of 6 pass | 6 of 6 pass |
| Build | 13 s, on Windows | 6 s, after `vinext init` |
| Worker size | 4.2 MiB, 910 KiB gzip | about 0.95 MiB, about 307 KiB gzip (estimate) |
| Maturity | widely used | labelled experimental by its authors [R] |

## Recommendation

**OpenNext**, re-evaluated when vinext leaves experimental status. Size is the main argument for vinext; the Worker size limits (3 MiB gzip on Free, 10 MiB on Paid [R]) are the risk for OpenNext and need checking against the real app.

## Evidence still missing

The real `apps/web` (self-hosted font, server actions, `next/image`, the cache layer, a call to the API Worker) has **not** been built for Workers with either adapter, and nothing has been **deployed** (S-A's deployed half). Until it is, this stays Proposed.

## Consequences if accepted

`apps/web` adds the adapter's config and a second Preview Worker; the web app reaches the API over a service binding or its public URL.

## Exit

Either adapter can be swapped for the other without changing application code; Vercel or a Node host remain fallbacks if both fail.
