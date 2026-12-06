# ADR-0009: Web app: Next.js App Router, Arabic right-to-left, self-hosted font, 360 px first

Status: **Accepted, skeleton built** · 2026-12-06 · Stack fixed by the brief (TD-11); Arabic-only copy is TD-25 (Proposed in Phase 0, kept unless English is required)

## Context

The users are Egyptian; the mock-ups are Arabic; most traffic will be on phones of about 360 px width.

## Decision

- **Next.js 16 App Router with React 19**, in `apps/web`. Pages are `<html lang="ar" dir="rtl">`.
- **One language, strings in one place**, no locale routing, until English is required.
- **Self-hosted IBM Plex Sans Arabic** through `@fontsource` (no request to a font service; no third-party tracking of visitors). The version is pinned to 5.3.0 because pnpm's release-age check blocks 5.3.1.
- **Design for 360 px first**; a desktop viewport is tested too.
- The browser smoke test (Playwright, using the installed Chrome) runs in CI at 360 px and on desktop: direction, language, font loaded, no horizontal scroll, no console errors.

## Evidence

- **[V]** `apps/web/e2e/smoke.spec.ts` passes locally and in the CI job "Browser smoke test".
- **Not built:** Tailwind, shadcn/ui and the rest of the brief's component stack; the connection from the web app to the API; authentication screens.

## Consequences

Layout uses logical properties (start/end), never left/right. Adding English later means routing and a string catalogue, which is cheaper to add than to remove.

## Exit

Add i18n with a new ADR when English is required.
