# Phase 3, batch 9: pilot operations, part 1

Status: built on `phase-3/core-backend`. Owner decision (9 Dec 2026): build the pilot operations the exit check found open.
Database: migration 025 (`app.company_leads`, `app.staff_setup_tokens`, `app.create_company_lead`, `app.admin_create_company`,
`app.issue_staff_setup_token`, `app.staff_set_password`, `app.public_job_gone`, `app.record_decision`, a guard on candidate
facts). API: modules `jobs` (public job page, sectors, share links), `organizations` (new: leads, companies, setup links,
dashboard), `identity` (password setup), `applications` (final decision), `candidates` (profile and facts).
Tests: `supabase/tests/pilot_operations_test.sql` (P1-P21) and `apps/api/test/pilot-operations.test.ts` (PO1-PO10).

## Operations

| Operation                     | Route                                    | Who                  |
| ----------------------------- | ---------------------------------------- | -------------------- |
| listCategories                | GET /public/categories                   | anyone               |
| getPublicJob                  | GET /public/jobs/{slug}                  | anyone               |
| createCompanyLead             | POST /public/company-leads               | anyone               |
| listCompanyLeads              | GET /admin/company-leads                 | admin                |
| createCompany                 | POST /admin/companies                    | admin                |
| issueStaffSetupLink (new)     | POST /admin/staff/{id}/setup-link        | admin                |
| setStaffPassword (new)        | POST /auth/staff/password-setup          | anyone with the link |
| getJobShareLinks              | GET /company/jobs/{id}/share-links       | owner, recruiter     |
| recordDecision                | POST /company/applications/{id}/decision | owner, recruiter     |
| getMyProfile, updateMyProfile | GET and PATCH /me/profile                | the candidate        |
| confirmOrCorrectFact          | PATCH /me/facts/{id}                     | the candidate        |
| getCompanyDashboard           | GET /company/dashboard                   | owner, recruiter     |

## Criteria

- **PO1** Anyone reads the 12 sectors in their order, focus first. (SQL P10)
- **PO2** The public job page shows a listed job with a schema.org JobPosting; a confidential job gets none (Google requires
  the employer); a job that was published and is now closed or expired is 410; a draft or unknown slug is 404. (SQL P9)
- **PO3** A company leaves a lead with no login; the same phone within a day is one lead; only admins read leads; nobody writes
  leads directly. (SQL P1-P3)
- **PO4** Only an admin creates a company, with its owner and a trial; the lead becomes converted; it is audited. The response has
  a one-time setup link (72 hours) that the admin gives the owner; the owner sets a password (10 characters at least) and can log
  in; the link works once; an email already in use is 409. (SQL P4-P8)
- **PO5** A new setup link stops the old one; setting a password ends that person's open sessions. (SQL P7)
- **PO6** Share links: one link per channel with UTM tags, for a published job only, for owners and recruiters.
- **PO7** The final decision (hired, rejected, offer declined) is taken once, by an owner or recruiter, from the shortlist on. Hiring
  needs a start date (from 30 days ago to a year ahead) and schedules the 90-day check at start + 90 days (internal measurement,
  never shown to the candidate); a rejection needs a reason from the list. History and audit rows are written. (SQL P11-P19)
- **PO8** The candidate reads and edits their profile (name, city, area, search status, email). The phone changes only by OTP.
  Completeness counts the five fields and at least one confirmed fact.
- **PO9** The candidate confirms, corrects or deletes their own facts. A fact a person verified cannot be corrected by the
  candidate, and no candidate can ever mark a fact verified or give it a verified source (matching trusts those). (SQL P20, P21)
- **PO10** The dashboard is computed from what happened: median days to the first shortlist (last 90 days), the company's baseline
  if recorded, interview attendance, 90-day retention once measured, and the things waiting for the company. Unknown is null,
  never a guess.

## Not in this batch

- `fit_hint` on the job page stays null: the page is public (no token is read) and the hint needs the candidate's data.
- `hr_hours_saved` stays null until HR time per CV is measured.
- Setup links are given to the owner by the admin; sending them by email comes with notifications (Phase 5).
- Rate limiting of the lead form by IP is left to a Cloudflare rule; the database already folds repeats from one phone.
