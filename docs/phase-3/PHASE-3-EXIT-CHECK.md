# Phase 3 exit check (9 Dec 2026, updated after batch 10)

## What the roadmap asked for: all built

Roadmap order (IMPLEMENTATION-ROADMAP.md, Phase 3), each with written criteria and one test per criterion:

| Roadmap item                                                                        | Batch | Migration           |
| ----------------------------------------------------------------------------------- | ----- | ------------------- |
| Jobs: social-media template, admin review, salary and requirement rules             | 1     | 018                 |
| Apply (OTP, consent, questions, send) with weekly quota, and multi-apply            | 2     | 019                 |
| Applicants, evidence shortlist, candidate profile, cross-company tests              | 3     | 020                 |
| Interviews by SMS link, apology and absence                                         | 4     | 021                 |
| Bulk stage moves with 30-second undo (extra)                                        | 5     | 022                 |
| Manual subscriptions, company verification, reporting and auto-hide                 | 6     | none (API over 004) |
| Scheduled jobs                                                                      | 7     | 023                 |
| Matching scores and evidence, rule-based (owner decision; AI later)                 | 8     | 024                 |
| Pilot operations, part 1 (job page, company onboarding, hiring, profile, dashboard) | 9     | 025                 |
| Privacy requests, appeals, admin actions, settings, audit logs                      | 10    | 026                 |

State: `pnpm check` green (lint, format, types, module boundaries, migration lock, SQL safety, secret scan, all API tests);
all SQL suites pass on PostgreSQL 16 and on PGlite.

## Operations in the spec that still have no route (31 of 120)

### A. Pilot operations with no outside service: built in batches 9 and 10

The owner chose to build them (9 Dec 2026). Batch 9 (migration 025): public job page and sectors, company leads and creation with
a one-time password setup link, final decision (offer and hire), candidate profile and facts, share links, company dashboard.
Batch 10 (migration 026): appeals, who viewed my data, data export, deletion requests, admin actions with a second-admin approval
and undo, settings, audit logs. Two spec operations were removed as duplicates of batch 6 routes: `listComplaints` and
`verifyCompany`.

### B. Phase 5 (need an outside service)

File upload and CV reading (POST /me/files, GET /me/extractions/{id}), verification documents (upload, open), SMS delivery and
transcription webhooks, payment webhook, voice recordings.

### C. After the pilot, or later product phases

Voice interview (all /me/voice-interviews, voice-invite, voice answers, pilot rating queue and reports), practical task, talent
pool, ready candidates and interest checks, team management, First 90 Days results (hire-results, hire-outcomes), catalog,
sector statistics, preferred categories.

Note: hiring now schedules the 90-day check (batch 9), but the company fills it in through `PUT /company/hire-outcomes/{id}`,
which belongs to First 90 Days. The first checks fall due 90 days after the first hire, so it is needed before the pilot's third
month ends.

## Owner setup still needed before Preview runs Phase 3

1. Apply migrations 018-026 to Preview.
2. Set `WEB_BASE_URL` (https) for the Worker.
3. Create the `app_cron` login (supabase/roles/app_cron.sql) and a second Hyperdrive bound as `HYPERDRIVE_CRON`.
4. Confirm the proposed rejection-reasons list (migration 020).
