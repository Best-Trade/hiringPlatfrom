# Phase 3, batch 2: applying to jobs and multi-apply

Status: built on `phase-3/core-backend`. Database rules: migration 019 (`app.apply_form`, `app.apply_to_job`,
`app.withdraw_my_application`, `app.application_requirement_answers`), on top of 013 (idempotency, quota lock) and 014 (consent per
application). API: `apps/api/src/modules/applications/` and `modules/candidates/` (consents). Tests: `supabase/tests/apply_flow_test.sql`,
`apps/api/test/candidate-applications.test.ts`.

Written before the code. Every line has a test named with its id. The multi-apply rules MA-1 to MA-13 come from
`docs/phase-0/ACCEPTANCE-CRITERIA-ADDENDUM.md` §2; the open points of DR-15 were decided by the owner on 2026-12-09:
**`POST /v1/me/applications/batch`, at most 5 jobs per call, HTTP 200 with one result per job.**

## The candidate's path

1. Log in with the phone: `POST /v1/auth/otp/request`, then `POST /v1/auth/otp/verify` (built in Phase 2).
2. Read what the job asks: `GET /v1/me/jobs/{id}/apply-form` (questions, requirements to confirm, consent text in force, quota).
3. Accept the processing consent once: `POST /v1/me/consents` with `purpose = application_processing` and the version in force.
4. Send one job (`POST /v1/me/applications`) or up to 5 (`POST /v1/me/applications/batch`). Each job carries its own consent
   versions and its own answers.
5. Follow up: `GET /v1/me/applications`, `POST /v1/me/applications/{id}/withdraw`, `GET /v1/me/application-quota`.

## Who may call what

| Operation | Route | Roles |
| --- | --- | --- |
| getApplyForm | `GET /v1/me/jobs/{id}/apply-form` | candidate |
| createApplication | `POST /v1/me/applications` | candidate |
| createApplicationsBatch | `POST /v1/me/applications/batch` | candidate |
| listMyApplications | `GET /v1/me/applications` | candidate |
| withdrawApplication | `POST /v1/me/applications/{id}/withdraw` | candidate |
| listMyConsents | `GET /v1/me/consents` | candidate |
| grantConsent | `POST /v1/me/consents` | candidate |
| withdrawConsent | `POST /v1/me/consents/{id}/withdraw` | candidate |

## Criteria

- **A1 Access.** Staff or an admin calling any route above gets 403; no token or an expired token gets 401 for the whole call,
  nothing partial (MA-12). The candidate always comes from the token, never from the body.
- **A2 Apply form.** For a published, open job: the application-stage screening questions in order (type, text, options,
  required), the job's "uncertain" requirements as required yes/no confirmations, the consent text and privacy-policy versions in
  force, whether the candidate already has an active processing consent, whether they already applied, and their quota. No match
  percentage or score anywhere (C1). A job that is not open answers 410 `job_not_open`; an unknown id answers 404.
- **A3 Consent.** `application_processing` is granted with the version in force (an old or unknown version answers 422
  `consent_text_not_current`). Granting it again while one is active returns the active one (no duplicate). Other purposes answer
  422 `consent_purpose_not_available` in this batch. A consent is never pre-ticked: the client must send it.
- **A4 Consent withdrawal.** Withdrawing is final (a second withdrawal answers 409). Withdrawing `application_processing`
  withdraws every open application of the candidate (submitted up to offer), with a status-history row for each.
- **A5 Answers per job (MA-3).** Each job's answers are checked against that job only. An item whose answers name a question of
  another job, repeat a question, or have the wrong type (yes/no not a boolean, a choice outside the options, empty or over 2000
  characters of text) fails alone with `reason = answers_invalid` and the question ids. An item missing a required question or a
  confirmation of an uncertain requirement fails alone with `reason = answers_missing` and the missing ids. A failed item creates
  and charges nothing, and its key is not kept, so the same key can be sent again after fixing.
- **A6 Never locked (MA-7, C1, C6).** Answering "no" to an uncertain requirement, or missing a must-have, never blocks applying.
- **A7 Consent per application (MA-2).** Each item carries the consent text version and privacy-policy version; a missing or old one
  rejects that item alone (`consent_version_required`, `consent_text_not_current`, `policy_version_not_current`); without an
  active processing consent the item is rejected with `consent_required`.
- **A8 Created.** A sent item creates one `submitted` application with its source, its answers, its requirement confirmations, one
  status-history row and one `audit_log` row (MA-9). Nothing changes stage automatically.
- **A9 Batch shape (MA-1, MA-4).** 1 to 5 items; 0 or 6 answers 400 before anything runs. Every item has its own result
  (`created`, `duplicate`, `rejected`, `quota_exceeded`, `job_closed`) in request order, with `application_id`, `replayed` and
  `reason`. The answer is HTTP 200 even when every item failed. One bad item never rolls back the others: each item runs in its own
  transaction.
- **A10 Idempotency (MA-5).** The same key with the same item returns the original result and creates and charges nothing
  (`replayed = true`). The same key with a different item: the single route answers 409 `idempotency_key_reused`; in a batch that item
  is `rejected` with that reason. Keys belong to one candidate. The server computes the item hash; the client never sends one.
- **A11 Quota (MA-6, MA-10).** 5 per week (setting `weekly_application_limit`, resets Saturday 00:00 Cairo). With 3 left, a batch of 5
  accepts exactly the first 3 in request order and the last 2 get `quota_exceeded`. A duplicate or a replay is never charged.
  Withdrawing never gives a slot back. Parallel batches of one candidate never pass the limit (database lock, tested in SQL).
- **A12 Duplicate (MA-8).** Applying to a job already applied to gives `duplicate` with the existing application id, no charge.
- **A13 Single route.** `POST /v1/me/applications` runs the same item rules and answers 201 with the application; failures map to
  HTTP: duplicate 409 `already_applied`, closed 410 `job_not_open`, quota 429 `weekly_application_limit_reached`, rejected 422 with
  the reason code and the ids.
- **A14 My applications.** The candidate's own applications only, newest first, each with the job's public fields, status, an
  Arabic status label, `submitted_at` and `can_withdraw`. No score, percentage or company note (C1).
- **A15 Withdraw.** Only the candidate's own application in `submitted`, `voice_requested`, `under_review`, `shortlisted`,
  `interview_scheduled` or `offer` can be withdrawn; it writes a status-history row and an `audit_log` row. Another candidate's
  application answers 404; any other status answers 409 `application_not_withdrawable`.
- **A16 Isolation (MA-11).** A batch may name jobs of several companies. Each company sees only its own applications, answers and
  requirement confirmations; another candidate sees none of them.
- **A17 Contract.** Every answer matches `specs/openapi/openapi.yaml`; errors are RFC 9457 problem documents.

## Spec changes in this batch

- New: `getApplyForm`, `createApplicationsBatch`.
- `createApplication` takes `idempotency_key`, `consent` and `requirement_answers`; drafts (`submit = false`) are dropped from this
  batch (nothing in Version 5 asks for a saved draft).
- `JobInput.requirements[].is_uncertain` (optional, default false): the company marks a requirement it cannot check from a CV.

## Not in this batch

Drafts, CV upload and voice apply (`method` is `cv` for now), match results and the per-requirement status shown to the candidate
(they need the matching queue), the talent pool and job-alert consents, and the company's applicants list (batch 3).
