# Phase 4, batch 2: company screens (first slice)

Written before the code; every line has a test named with its id. Screens for company staff, under `/employer`.
API: Phase 3 batches 1 and 3 (`docs/phase-3/BATCH-1-JOBS.md`, `BATCH-3-APPLICANTS.md`).

## In this slice

Staff sign-in, my company's jobs, one job with its applicants, one application with the move and reject actions.
Not in this slice (next): create and edit a job, interviews, bulk moves, shortlist view, contact unlock, subscription, verification.

## Criteria

- **E1 Sign-in.** Email and password at `/employer/login`. Wrong email and wrong password give the same Arabic message (no
  enumeration). The tokens live in their own httpOnly cookies (`hp_staff_at`, `hp_staff_rt`), never the candidate's, and are
  never in the page. A safe `next` only (same rule as the candidate sign-in).
- **E2 Guard.** Every `/employer` page except the login needs the staff session: no session goes to the login with `next`;
  an expired access token goes through `/employer/session/refresh`. A candidate session does not open a company page.
- **E3 Jobs list.** My company's jobs with title, status in Arabic, city, applicant counts when the API sends them. Four states:
  loading, empty ("no jobs yet"), error with retry, data. A filter by status.
- **E4 Job page.** Job facts, the admin's return reason when the job was returned to the company, and the applicants of the job:
  display name, city, status, "answered", date applied. Keyset paging ("show more"). No contact detail, no match percentage
  (scores are pending in Phase 3, so a "not scored yet" note, never a made-up number).
- **E5 Job actions.** Submit for review (draft only) and close (published or paused, behind a confirmation). The result is
  shown; an API refusal is shown in Arabic.
- **E6 Application page.** Requirement checks, answers with their questions, history with who and when, the candidate's facts,
  whether contact is open. Another company's application is a 404 page.
- **E7 Moves.** Buttons for the moves the API allows from the current status (B8). Reject needs a reason from the fixed list
  and takes an optional note (max 1000). A 409 is shown as "this move is not allowed from here". A department manager's 403 is
  shown as "you can look but not move".
- **E8 Rules.** No automatic action anywhere (G5); no match percentage for a candidate screen or a score merged into one number
  (the three scores stay separate when they exist).
- **E9 Layout.** Arabic, RTL, 360px without horizontal scroll, touch targets of at least 44px (G3), keyboard reachable.
- **E10 Errors.** The API unreachable gives the screen's error state, never a blank page or a stack trace.

## Open

U-06 accessibility target; wording of errors; run against the real Preview API.
