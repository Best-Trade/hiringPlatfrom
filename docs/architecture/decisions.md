# Decision log

> From 2026-12-06 decisions are recorded one per file in [`docs/adr`](../adr/README.md). This log is kept as history; where it disagrees with an ADR (for example it still names Fastify), the ADR is current.

Status: **Accepted** (owner approved), **Proposed** (recommended, awaiting approval or evidence), **Open**.

| ID | Date | Decision | Status |
|---|---|---|---|
| D-01 | 2026-12-05 | Modular monolith in a pnpm and Turborepo monorepo; no microservices | Accepted (project brief) |
| D-02 | 2026-12-05 | The API alone accesses the database; the web app is its client | Accepted |
| D-03 | 2026-12-05 | Keep Fastify. Prove it on Workers with Hyperdrive; consider Hono or a Node host only if that fails, with the evidence recorded | Proposed, needs spike |
| D-04 | 2026-12-05 | One authentication system: extend the existing token design to staff and admins; no Supabase Auth. Reconfirmed when the Phase 2 brief listed Supabase authentication | Accepted |
| D-05 | 2026-12-05 | vinext as the Cloudflare adapter. It is in beta, so prove it first and pin the version | **Superseded 2026-12-08** by DR-07 / ADR-0010: OpenNext |
| D-06 | 2026-12-05 | The zip is the specification source; copied into the repository with migrations renamed and unchanged | Accepted |
| D-07 | 2026-12-05 | Fix access-control gaps in a new migration `006` before feature work | Accepted |
| D-08 | 2026-12-05 | Module boundaries, one-way dependencies and communication rules in [modules.md](modules.md) | Accepted |
| D-09 | 2026-12-05 | No `database` or `types` package until a second consumer exists | Accepted |
| D-10 | 2026-12-05 | Admin screens live in the web app under their own route group and session | Accepted |
| D-11 | 2026-12-05 | Node 22 (`.nvmrc`, `engines`) and pnpm 11 (`packageManager`). pnpm 12 did not start under the corepack shipped with Node 22.21.0 | Accepted |
| D-12 | 2026-12-05 | TypeScript stays on 5.9: the lint tooling does not support 6.1 or newer | Accepted |
| D-13 | 2026-12-05 | `003` is part of the migration chain, because `006` requires it; the internships feature stays off until it is built (was O-10) | Accepted with `006` |

## Spike exit criteria

**vinext (D-05):** builds and runs in `workerd`; an Arabic RTL page with a self-hosted font; a server-rendered public page; a protected route; a call to the API over a service binding; confirms how bindings are configured.

**API on Workers (D-03):** `/v1/plans`, the OTP flow and one tenant route run in `workerd` against PostgreSQL through Hyperdrive's local mode; the session context does not leak between requests; client address is available; queue and cron handlers can be exported.

Both need new dependencies, so each starts only after approval. Both need Node 22 or newer, which the project now pins.

## Open

| ID | Question | Recommendation | Blocks |
|---|---|---|---|
| O-01 | Licence as an electronic recruitment agency, and transfer of personal data outside Egypt | Lawyer, now. Synthetic data until answered | Real users |
| O-02 | The specifications use both `/company/...` and `/employer/...` for company staff | Choose one before those routes are built; `/employer` is used by three of four files and by the code | Company routes |
| O-03 | `runEmployeeDocumentPurge` is specified as an HTTP operation | Run it from Cron only | Phase 3 |
| O-04 | How webhooks reach the API if it has no public route | A narrow public route for `/v1/webhooks/*` | Webhooks |
| O-05 | Password hashing method on the target runtime | Decide inside the API spike | Staff login |
| O-06 | Confirm: candidates never see a percentage (C1) | Confirm; the v5 rules page agrees | Frontend |
| O-07 | Approve general rules G1 to G10 | Approve | Frontend |
| O-08 | Accessibility target | WCAG 2.1 AA | Design system |
| O-09 | SMS, AI and payment providers | Behind interfaces until chosen | Product slices |
| O-11 | `SCREENS.md` and Blueprint v1.6 are cited but were not supplied | Supply if they exist | Traceability |
| O-12 | Large design files in git | Keep for now (about 18 MB total); revisit before the first push | First commit |
