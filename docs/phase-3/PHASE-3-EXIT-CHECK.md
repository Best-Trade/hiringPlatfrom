# Phase 3 exit check (9 Dec 2026)

## What the roadmap asked for: all built

Roadmap order (IMPLEMENTATION-ROADMAP.md, Phase 3), each with written criteria and one test per criterion:

| Roadmap item | Batch | Migration |
| --- | --- | --- |
| Jobs: social-media template, admin review, salary and requirement rules | 1 | 018 |
| Apply (OTP, consent, questions, send) with weekly quota, and multi-apply | 2 | 019 |
| Applicants, evidence shortlist, candidate profile, cross-company tests | 3 | 020 |
| Interviews by SMS link, apology and absence | 4 | 021 |
| Bulk stage moves with 30-second undo (extra) | 5 | 022 |
| Manual subscriptions, company verification, reporting and auto-hide | 6 | none (API over 004) |
| Scheduled jobs | 7 | 023 |
| Matching scores and evidence, rule-based (owner decision; AI later) | 8 | 024 |

State: `pnpm check` green (lint, format, types, module boundaries, migration lock, SQL safety, secret scan, all API tests);
all SQL suites pass on PostgreSQL 16 and on PGlite.

## Operations in the spec that still have no route (61 of 119)

### A. Pilot operations with no outside service: not built yet (proposed batches 9 and 10)

| Area | Operations |
| --- | --- |
| Public job page | GET /public/jobs/{slug}, GET /public/categories |
| Company onboarding | POST /public/company-leads, GET /admin/company-leads, POST /admin/companies |
| Offer and hire | POST /company/applications/{id}/decision |
| Candidate profile (typed in, no CV reading) | GET and PATCH /me/profile, PATCH /me/facts/{id} |
| Privacy rights | GET /me/data-access, POST /me/data-export, POST /me/deletion-request, GET /admin/deletion-requests, POST /admin/deletion-requests/{id}/execute |
| Appeals (no AI) | GET and POST /me/appeals, GET /company/appeals, POST /company/appeals/{id}/resolve, GET /admin/appeals, POST /admin/appeals/{id}/resolve |
| Admin hub | GET and PATCH /admin/settings, POST /admin/actions, POST /admin/actions/{id}/revert, GET /admin/complaints, GET /admin/audit-log, GET /company/audit-log |
| Company basics | GET /company/dashboard, GET /company/jobs/{id}/share-links |

`POST /admin/companies/{id}/verification` overlaps with batch 6's verification-calls and verification-decision; proposal: drop it
from the spec.

### B. Phase 5 (need an outside service)

File upload and CV reading (POST /me/files, GET /me/extractions/{id}), verification documents (upload, open), SMS delivery and
transcription webhooks, payment webhook, voice recordings.

### C. After the pilot, or later product phases

Voice interview (all /me/voice-interviews, voice-invite, voice answers, pilot rating queue and reports), practical task, talent
pool, ready candidates and interest checks, team management, First 90 Days results (hire-results, hire-outcomes), catalog,
sector statistics, preferred categories.

## Owner setup still needed before Preview runs Phase 3

1. Apply migrations 018-024 to Preview.
2. Set `WEB_BASE_URL` (https) for the Worker.
3. Create the `app_cron` login (supabase/roles/app_cron.sql) and a second Hyperdrive bound as `HYPERDRIVE_CRON`.
4. Confirm the proposed rejection-reasons list (migration 020).
