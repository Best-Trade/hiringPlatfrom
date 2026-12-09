# Phase 3, batch 3: the company's applicants, shortlist and candidate profile

Status: built on `phase-3/core-backend`. Database rules: migration 020 (`app.rejection_reasons`, `app.change_application_stage`,
`app.record_application_view`), on top of row-level security (001, 006) and `app.unlock_contact` (006). API:
`apps/api/src/modules/applications/company.routes.ts`. Tests: `supabase/tests/company_applicants_test.sql`,
`apps/api/test/company-applications.test.ts`, `apps/api/test/contract.test.ts` (C13).

Written before the code; every line has a test named with its id. Screens 11, 12 and 13 of
`docs/product/source/1-Core/for-developers/ACCEPTANCE-CRITERIA.md`; rules G5/T5 (no automatic rejection) and T6 (contact).

**Owner decision, 9 Dec 2026:** matching (AI) is not built yet, so this batch ships with **scores pending**. Every applicant has
`scores = null` and `scores_status = "pending"`; the shortlist's requirement checks are `unverified`, with the candidate's own
yes/no as the evidence of an uncertain requirement (C6). Scores and evidence plug in later without changing the API shape.

## Who may call what

| Operation | Route | Roles |
| --- | --- | --- |
| listJobApplications | `GET /v1/company/jobs/{id}/applications` | company_owner, recruiter, dept_manager (assigned jobs only) |
| getShortlist | `GET /v1/company/jobs/{id}/shortlist` | company_owner, recruiter, dept_manager (assigned jobs only) |
| getApplicationForCompany | `GET /v1/company/applications/{id}` | company_owner, recruiter, dept_manager (assigned jobs only) |
| changeApplicationStage | `POST /v1/company/applications/{id}/stage` | company_owner, recruiter |
| unlockContact | `POST /v1/company/applications/{id}/contact` | company_owner, recruiter |
| listRejectionReasons | `GET /v1/company/rejection-reasons` | company_owner, recruiter, dept_manager |

## Criteria

- **B1 Access.** Candidates and admins get 403, no token 401. A department manager reads but never moves an application or opens
  contact details (403).
- **B2 Isolation.** Another company's job or application answers 404 on every route (never 403, so ids cannot be probed), and so does
  a job not assigned to a department manager. Nothing of company B ever appears for company A.
- **B3 List.** Applicants of the job, newest first, without drafts: a display name (first name and the first letter of the next name
  until the shortlist, the full name from the shortlist on), city, method, status, `answered` as required answers over required
  questions, whether there is a voice interview, the date applied, and no contact detail.
- **B4 Views and paging.** `all` (default) and `needs_review` list everyone while scores are pending; `ranked` and
  `insufficient_evidence` are empty until matching exists. Filter by status; keyset cursor; `limit` 1 to 100; a bad cursor is 400.
- **B5 Reasons.** The fixed list of rejection reasons is readable by every company role and writable by nobody.
- **B6 Open.** Opening an application returns the list fields plus the requirement checks, the answers with their questions, the
  status history, the candidate's facts, whether contact is open, and when the company first opened it.
- **B7 View audit.** The first open stamps `first_viewed_at` once; every open writes a `candidate.view` audit row on the candidate,
  so it shows in the candidate's "who viewed my data".
- **B8 Moves.** A person moves an application: submitted or voice_requested to under_review, shortlisted or rejected; under_review to
  shortlisted or rejected; shortlisted back to under_review or to rejected; interview_scheduled to rejected. Anything else answers
  409 `stage_change_not_allowed` (withdrawn, rejected, job_closed and hired never move here; offers, hires and interviews have their
  own operations). The same move twice changes nothing.
- **B9 Rejection.** Needs a reason (400 `reason_required`) from the fixed list (400 `invalid_reason`); an optional note of at most
  1000 characters. The candidate sees the outcome, never the reason or the note.
- **B10 Record.** Every move writes one status-history row naming the person, the reason and the note, and one audit row.
- **B11 Shortlist.** shortlisted, interview_scheduled, offer and hired applicants, with full names and the requirement checks.
- **B12 Contact (T6).** Opens only from the shortlist on (409 `contact_locked` before), for owner or recruiter, and every unlock writes
  a `contact.unlock` audit row on the candidate.
- **B13 No automatic stage change (G5).** Only candidates (sending, withdrawing) and company staff (moves) write status history in
  this batch.
- **B14 Contract.** Every answer matches `specs/openapi/openapi.yaml`; errors are RFC 9457 problem documents.

## Spec changes in this batch

- `ApplicantRow.scores` may be null, with `scores_status` (`pending` or `ready`).
- `listJobApplications`: default `view = all`, default `sort = newest` (match and coverage fall back to newest until scores exist).
- `changeApplicationStage`: `to_status` is one of under_review, shortlisted, rejected; answers `{application_id, status}`.
- `ApplicationDetail`: typed `answers` (with the question) and `history`, plus `first_viewed_at`. `ShortlistEvidence` is split out of
  `ShortlistEntry` so `ApplicationDetail` has one level of `allOf`.
- New: `listRejectionReasons`.

## To confirm with the owner

The rejection reasons are a proposal: must requirement not met, experience below what is needed, salary expectation differs, place or
hours do not fit, stronger candidates, position filled, other. Changing the list is a new migration.

## Not in this batch

Scores, coverage, evidence confidence and highlights (matching), bulk stage change with undo, interviews, offers and hire decisions,
the talent pool.
