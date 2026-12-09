# Phase 3, batch 6: reports and auto-hide, company verification, manual subscriptions

Status: built on `phase-3/core-backend`. No new migration: the rules were built and tested in Phase 2 (migration 004,
`supabase/tests/growth_trust_test.sql`). This batch is the API on top of them. API: `apps/api/src/modules/trust-safety/` and
`apps/api/src/modules/subscriptions/`. Tests: `apps/api/test/trust-and-subscriptions.test.ts` (TS1 to TS14, with contract checks).

Sources: operations of `specs/openapi/openapi-growth.yaml` (trust, verification, subscription) and their T-R, T-V rules in migration 004.

## Who may call what

| Operation | Route | Who |
| --- | --- | --- |
| reportJob | `POST /v1/public/jobs/{id}/reports` | candidate (verified phone) |
| reportCompany | `POST /v1/public/companies/{id}/reports` | candidate (verified phone) |
| listMyReports | `GET /v1/me/reports` | candidate |
| reportCandidate | `POST /v1/employer/candidates/{id}/reports` | company_owner, recruiter |
| listMyJobHideEvents | `GET /v1/employer/job-hide-events` | company_owner, recruiter |
| respondToJobHide | `POST /v1/employer/job-hide-events/{id}/response` | company_owner, recruiter |
| getMyVerification / requestVerification | `GET` / `POST /v1/employer/verification` | company_owner |
| cancelMySubscription | `POST /v1/employer/subscription/cancel` | company_owner |
| listReports, decideReport | `GET /v1/admin/reports`, `POST /v1/admin/reports/{id}/decision` | admin |
| decideJobHide | `POST /v1/admin/job-hide-events/{id}/decision` | admin |
| recordVerificationCall, decideCompanyVerification | `POST /v1/admin/companies/{id}/verification-calls`, `.../verification-decision` | admin |
| startCompanyTrial, recordManualPayment | `POST /v1/admin/companies/{id}/subscription/trial`, `.../payments` | admin |

## Criteria

- **TS1 Reporting.** Only a candidate reports a job or a company; a reason from the fixed list; unknown fields 400; an unknown job or
  company 404.
- **TS2 Once.** One report per candidate, target and reason; the second is 409 `duplicate_report` (T-R2).
- **TS3 Auto-hide.** Three different candidates with a serious reason (money_request, sensitive_data_request, fake_job) hide a
  published job for review; open applications and interviews are not touched (T-R3, T-R7).
- **TS4 My reports.** A candidate sees only their own reports and their outcome, with no company details.
- **TS5 The company never sees who reported** (T-R5): it sees the hide event with the number of reports only. Another company sees
  nothing; a department manager is refused.
- **TS6 Company answer** within 3 working days, at least 10 characters, once the event is undecided; another company gets 404.
- **TS7 Admin queue.** Priority 1 (money, sensitive data) first, then oldest; undecided for more than 24 hours is marked overdue;
  filters by status and priority. Only admins.
- **TS8 Admin decision** with a written reason (10 characters at least), once (409 `already_decided`); the reporter sees the result.
- **TS9 Restore or keep hidden** with a written reason, once; restoring publishes the job again.
- **TS10 A company reports a candidate** only if the candidate applied to it (otherwise 404, revealing nothing). Admin review only;
  no automatic action on the candidate.
- **TS11 Verification request.** The owner sees the state and the latest document of each type (status and the reason meant for the
  company; never the storage key, never the admin's call notes). Requesting needs both documents; requesting while pending or
  verified is 409.
- **TS12 Verification decision.** "Verified" needs a passed phone call after the last upload (T-V4); needs_correction and rejected
  need a reason (T-V3); verification lasts 12 months. Only admins.
- **TS13 Cancel renewal.** The owner only; the subscription keeps working until the end of the period.
- **TS14 Manual subscriptions.** An admin starts a trial (14 days, 60 for a founding partner) and records a manual payment (Fawry or
  wallet, after checking it). The same payment reference twice never extends twice.

## Not in this batch

- **Uploading verification documents** (`uploadCompanyDocument`) and opening them (`openCompanyDocument`) need file storage, which
  comes with Phase 5 (utilities). Until then documents can only be added by an admin script.
- **Payment gateway webhook** (`paymentWebhook`): no gateway is chosen yet; payments are recorded by an admin.
- Escalating overdue reports and hide events, verification renewal reminders and subscription state changes run as scheduled jobs:
  batch 7.
