# Phase 3, batch 1: company jobs and the admin review queue

Status: built on `phase-3/core-backend`. Database rules: migration 018 (`app.job_review_guard`, `app.review_job`, `app.close_job`).
API: `apps/api/src/routes/company-jobs.ts`, `apps/api/src/routes/admin-jobs.ts`. Tests: `apps/api/test/company-jobs.test.ts`.

These are the acceptance criteria written before the code (IMPLEMENTATION-ROADMAP, Phase 3: "close the operations that have no
acceptance criteria before building each one"). Every line has a test named with its id.

## Who may call what

| Operation | Route | Roles |
| --- | --- | --- |
| listCompanyJobs | `GET /v1/company/jobs` | company_owner, recruiter, dept_manager (assigned jobs only) |
| createJob | `POST /v1/company/jobs` | company_owner, recruiter |
| getCompanyJob | `GET /v1/company/jobs/{id}` | company_owner, recruiter, dept_manager (assigned jobs only) |
| updateJob | `PATCH /v1/company/jobs/{id}` | company_owner, recruiter |
| submitJobForReview | `POST /v1/company/jobs/{id}/submit-for-review` | company_owner, recruiter |
| closeJob | `POST /v1/company/jobs/{id}/close` | company_owner, recruiter |
| getJobReviewQueue | `GET /v1/admin/jobs/review-queue` | any active admin |
| reviewJob | `POST /v1/admin/jobs/{id}/review` | any active admin |

## Criteria

- **J1 Access.** A candidate, an admin or a department manager calling a company write operation gets 403. Staff or a candidate
  calling an admin operation gets 403. No token gets 401. The company always comes from the token, never from the body.
- **J2 Isolation.** Another company's job, and a job not assigned to a department manager, answers 404 (not 403), so ids cannot be probed.
  Nothing from company B ever appears in company A's list.
- **J3 Create.** A valid body creates a `draft` job with a stable generated slug, the caller as `created_by`, and its requirements and
  screening questions stored in the order sent. Answer: 201 with the job.
- **J4 Validation.** Bad input answers 400 before touching the database: salary min not above 0 or max below min, more than 5 `must`
  requirements, empty title, unknown enum, more than 7 work days, start time without end time, a `choice` question with fewer than 2 options.
- **J5 List and read.** The list is the company's jobs, newest first, filterable by status, each with application counts by status.
  A department manager sees only jobs assigned to them. Reading one job also returns the admin's latest review decision and reason.
- **J6 Edit.** An edit replaces the job's content, requirements and questions; the slug never changes. A `draft` or `pending_review` job
  keeps its status. A `published` or `paused` job whose content changed goes back to `pending_review` and leaves the public list until an
  admin publishes it again; the same content sent again changes nothing. A `closed`, `expired` or `hidden` job answers 409 `job_not_editable`.
- **J7 Submit.** Only a `draft` goes to `pending_review` (else 409 `job_not_draft`). A job flagged "salary at the interview" answers 409:
  it goes through the salary exception request instead.
- **J8 Close.** Owner or recruiter closes a job; every application nobody has decided on gets `job_closed` (migration 018), and the answer
  says how many. Closing a job that is already closed answers 409 `job_not_closable`.
- **J9 Review queue.** An admin sees every company's `pending_review` jobs, oldest first, with the company's name and verification state,
  the job's content, and flags for what a reviewer should check (no working hours times, no must-have requirement, salary hidden from the ad).
- **J10 Review.** `publish` puts the job on the public list. `return_to_company` needs a `reason_code` (else 400) and puts the job back to
  `draft`, where the company reads the reason. A job not in review answers 409. The publish rules still hold: an unverified company answers
  403 `company_not_verified`, a full plan answers 409 `plan_open_jobs_limit`.
- **J11 Audit.** Create, edit, submit, close and review each write one `audit_log` row naming the actor.
- **J12 Contract.** Every answer matches `specs/openapi/openapi.yaml`; errors are RFC 9457 problem documents.

## Spec changes in this batch

- `JobInput.job_title_id` (optional): a category with an approved title list needs a title from it before an admin can publish (S6).
- `Job.review`: the latest admin decision (`decision`, `reason_code`, `note`, `decided_at`) or null.

## Not in this batch

Share links, ready candidates and interest checks; the salary exception request routes; job title list; automatic detection of
discriminatory wording (the queue shows the text and flags; the admin decides).
