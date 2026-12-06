# ADR-0010: Next.js on Cloudflare: OpenNext or vinext

Status: **Proposed, recommending OpenNext** · 2026-12-06 · Owner decision **DR-07 is open**. The adapter is wired into `apps/web` and deployed to Preview as a spike result; it is not a commitment until the owner accepts it.

## Context

Next.js does not run on Workers by itself; an adapter is needed. Two were tried in Phase 0 on a toy app; the OpenNext adapter has now been run on the real `apps/web` and deployed.

## Options

| | OpenNext (`@opennextjs/cloudflare` 1.20.20, Next 16.5.0) | vinext 1.4.7 (Vite 8.4.1) |
|---|---|---|
| Phase 0 toy app (Arabic RTL page, API route, middleware redirect, 404) | 6 of 6 pass | 6 of 6 pass |
| Real `apps/web` | **built, deployed, smoke test 22 of 22 live** | **not tried** |
| Worker size | real app 4.3 MiB, **918 KiB gzip**; with the extra spike routes 1,016 KiB gzip | toy app about 307 KiB gzip (estimate) |
| Maturity | widely used | labelled experimental by its authors [R] |

## Evidence (OpenNext on the real app) [V]

- **Local Worker** (`wrangler dev`): the existing Playwright smoke test (360 px and desktop, Arabic RTL, self-hosted font, 44 px targets, no foreign origin, 404) passed **22 of 22**.
- **Deployed Preview** (`hiring-web-preview` on the project's Cloudflare account): same test, **22 of 22**, start-up 16 ms.
- A spike copy with extra routes, deployed and checked in Chrome:
  - **server action** set a cookie and redirected;
  - **middleware** redirected `/company/*` without a cookie (307) and let a request with one through;
  - **`next/image`** returned a resized PNG through the Images binding;
  - the server component called the API Worker through a **service binding** and got HTTP 200. Source: `docs/phase-0/validation/spike-s-a-opennext-real-app/`.
- **End to end on Preview:** `/jobs` on the web Worker shows jobs read from the Preview database through the service binding, the API Worker and Hyperdrive (two synthetic jobs; a confidential job shows no company name and a hidden salary shows nothing). The browser tests pass against it, and against a stand-in API in CI.
- CI now builds the Worker on Linux and fails if it exceeds 2 MiB gzip (the Free plan limit is 3 MiB gzip [R]).

## Findings that shape the work

- **A Worker cannot call another workers.dev Worker by its public URL** (Cloudflare refuses it); the web server must use the service binding `API` declared in `apps/web/wrangler.jsonc`.
- **The Preview API Worker was stale** (it still returned `price_egp` as a string, deployed before the contract fix `f02ee5a`); it was redeployed, and now also serves `GET /v1/public/jobs`.
- **The build fails on Windows** with `EPERM: symlink`, because pnpm's linked layout needs Developer Mode. A flat install (`nodeLinker: hoisted`) in a scratch copy worked, and CI on Linux needs neither. Documented in `docs/LOCAL-DEVELOPMENT.md`; the repository keeps its normal layout.
- The adapter pulls in many dependencies (215 packages added) and the Worker is about three times the size of vinext's toy app.

## Not tested

vinext on the real app; ISR and the incremental cache (none configured, by design: nothing may cache personal data without a decision); queue and scheduled exports; real traffic, cold starts under load, and the cost of the Images binding beyond the free allowance.

## Recommendation

Accept **OpenNext**, and re-evaluate vinext when it leaves experimental status or if the 3 MiB limit becomes a problem. The size guard in CI will show that early.

## Consequences if accepted

`apps/web` keeps the adapter, `wrangler.jsonc` and the CI build; the web app reaches the API only through the service binding; a deploy step for the web Worker is added when Preview deployment is automated.

## Exit

Either adapter can be swapped for the other without changing application code; Vercel or a Node host remain fallbacks.
