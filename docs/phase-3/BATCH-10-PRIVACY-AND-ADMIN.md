# Phase 3, batch 10: privacy requests, appeals, admin actions and settings

Status: built on `phase-3/core-backend`. Owner decision (9 Dec 2026): build the pilot operations the exit check found open.
Database: migration 026 (`app.create_appeal`, `app.resolve_appeal`, `app.my_data_export`, `app.request_deletion`,
`app.execute_deletion`, `app.admin_action_approvals`, `app.approve_admin_action`, `app.perform_admin_action`,
`app.revert_admin_action`, `app.update_settings`, `app.is_senior_admin`). API: `candidates` (appeals and privacy) and
`platform` (admin actions, settings, audit logs). Tests: `supabase/tests/privacy_and_admin_test.sql` (R1-R29) and
`apps/api/test/privacy-and-admin.test.ts` (PA1-PA10).

## Operations

| Operation                                   | Route                                      | Who                                               |
| ------------------------------------------- | ------------------------------------------ | ------------------------------------------------- |
| listWhoViewedMyData                         | GET /me/data-access                        | the candidate                                     |
| requestDataExport                           | POST /me/data-export                       | the candidate (200 with the JSON file; see below) |
| requestDeletion                             | POST /me/deletion-request                  | the candidate                                     |
| listMyAppeals, createAppeal                 | GET and POST /me/appeals                   | the candidate                                     |
| listCompanyAppeals, resolveAppealAsCompany  | /company/appeals                           | owner, recruiter                                  |
| listAppealsAdmin, resolveAppealAsAdmin      | /admin/appeals                             | admin                                             |
| listDeletionRequests                        | GET /admin/deletion-requests               | admin                                             |
| executeDeletion                             | POST /admin/deletion-requests/{id}/execute | senior admin                                      |
| performAdminAction                          | POST /admin/actions                        | admin (suspending a company needs an approval)    |
| approveAdminAction (new)                    | POST /admin/action-approvals               | senior admin                                      |
| revertAdminAction                           | POST /admin/actions/{id}/revert            | senior admin                                      |
| getPlatformSettings, updatePlatformSettings | /admin/settings                            | admin reads, senior admin changes                 |
| getAuditLogAdmin                            | GET /admin/audit-log                       | admin                                             |
| getCompanyAuditLog                          | GET /company/audit-log                     | company owner                                     |

## Criteria

- **PA1** The candidate sees which company viewed their data or opened their contact details, and when.
- **PA2** A candidate opens an appeal on their own application (dispute, human review) or their own fact (correction), with a reason
  of 10 characters at least; it is due in 5 working days (Friday and Saturday off). One open appeal of a kind on the same thing.
  Transcription appeals wait for the voice interview. (SQL R1-R4)
- **PA3** A company sees and answers only disputes and review requests about its own applications; a data correction is the
  platform's. A closed appeal stays closed. (SQL R5-R8)
- **PA4** An admin answers any appeal; accepting a correction gives the fact the proposed value. Every answer is audited and the
  candidate gets a message. (SQL R9)
- **PA5** The candidate downloads all their data (profile, contact, facts, applications with answers and history, consents,
  appeals, requests, reports, who viewed their data) as one JSON file, at once. Nobody else's data is in it. (SQL R10, R11)
- **PA6** One deletion request at a time, due in 30 days. Only a senior admin carries it out: files and facts are deleted (the file
  keys are returned for the storage clean-up), open applications are withdrawn, consents and sessions end, the record is
  anonymised, and each company that held the candidate is told. Once only. (SQL R12-R16)
- **PA7** Admin actions (disable or enable a staff account, hide or unhide a job, suspend or unsuspend a company) need a reason and
  the right kind of target, refuse a target already in that state, and are audited. Suspending a company needs a one-time approval
  (30 minutes) from a different senior admin. (SQL R17-R23)
- **PA8** A senior admin undoes an action once. (SQL R24, R25)
- **PA9** Admins read the settings; only a senior admin changes them, only known keys, within limits; each change is audited with
  before and after. Nobody writes settings directly. (SQL R26-R29)
- **PA10** A company owner reads the company's audit log (the platform appears as "Platform team"; who reported the company stays
  hidden); admins read everything with names. Newest first, paged by id.

## Spec changes

- `requestDataExport` answers 200 with the file instead of 202 and a link later: the pilot has no file storage or email yet,
  and a direct download needs neither.
- New `approveAdminAction` (the second admin's approval the spec already asked for).
- Removed `listComplaints` (the same as `listReportsAdmin`, GET /admin/reports, batch 6) and `verifyCompany` (replaced by
  verification calls and the verification decision, batch 6).

## Not in this batch

- Candidate accounts cannot be disabled (only staff accounts); voice transcription appeals and evidence files come with the voice
  interview and file storage.
- Messages to companies and candidates are queued in `app.notifications`; sending them is Phase 5.
