# Phase 3, batch 4: interviews by SMS link (with apology and absence)

Status: built on `phase-3/core-backend`. Database rules: migration 021 (`app.propose_interview`, `app.interview_for_link`,
`app.interview_link_act`, `app.cancel_interview`, `app.mark_attendance`, `app.absence_for_link`, `app.record_sms_result`), on top of
migration 012 (free apology, attendance, absence answer). API: `apps/api/src/modules/interviews/`. Tests:
`supabase/tests/interview_links_test.sql` (IL1 to IL30) and `apps/api/test/interviews.test.ts` (I1 to I14, with contract checks).

Written before the code. Sources: `docs/phase-0/ACCEPTANCE-CRITERIA-ADDENDUM.md` section 3 (AB-1 to AB-11), the operations
`proposeInterview`, `getInterviewByLink`, `actOnInterviewByLink` and `markAttendance` in `specs/openapi/openapi.yaml`.

## How it works

1. A company owner or recruiter proposes 1 to 6 slots to a **shortlisted** applicant, with a place and an optional answer deadline.
2. The API makes a random link token (32 bytes, base64url), gives the database only its SHA-256, commits, and then sends one SMS:
   `WEB_BASE_URL/i/<token>`. The SMS holds no name and no job title; the page behind the link shows those.
3. The candidate opens the link with no login. They pick a slot (this confirms the interview and moves the application to
   `interview_scheduled`), ask for another time, or decline. After confirming, "cancel" is the free apology of migration 012, open
   until 2 hours before the interview.
4. The company may cancel an open interview (to answer a request for another time, or when the SMS did not arrive) and propose again.
   A confirmed candidate is told by SMS.
5. After the interview the company marks attendance. A no-show sends the candidate a reply link (`WEB_BASE_URL/a/<token>`) that is
   open for 48 hours. **No absence ever costs quota** (AB-7).

If the SMS provider fails, the interview is still saved; the answer says `sms: "failed"` and the notification is recorded as failed.
The plain token exists only in the SMS, so it cannot be re-sent: the company cancels and proposes again.

## Who may call what

| Operation | Route | Who |
| --- | --- | --- |
| proposeInterview | `POST /v1/company/applications/{id}/interviews` | company_owner, recruiter |
| listApplicationInterviews (new) | `GET /v1/company/applications/{id}/interviews` | company_owner, recruiter, dept_manager (assigned jobs) |
| cancelInterview (new) | `POST /v1/company/interviews/{id}/cancel` | company_owner, recruiter |
| markAttendance | `POST /v1/company/interviews/{id}/attendance` | company_owner, recruiter |
| getInterviewByLink | `GET /v1/links/interviews/{token}` | anyone with the link (public route) |
| actOnInterviewByLink | `POST /v1/links/interviews/{token}/actions` | anyone with the link (public route) |
| getAbsenceByLink (new) | `GET /v1/links/absences/{token}` | anyone with the link (public route) |
| respondToAbsenceByLink (new) | `POST /v1/links/absences/{token}/response` | anyone with the link (public route) |

## Criteria

- **I1 Access.** Only the owner or a recruiter proposes, cancels or marks attendance; a department manager reads only. Candidates
  and admins get 403. Another company's application or interview is 404. Only a shortlisted (or already interview-scheduled)
  application can be invited. (IL1-IL3, I1, I10, I12, I13)
- **I2 Slots.** 1 to 6 slots, each in the future, at most 4 hours long, end after start, no repeats; a place is required (300
  characters at most); an answer deadline must be in the future and before the first slot. Unknown fields are refused. (IL4-IL5b, I2)
- **I3 Link token.** Random, 256 bits, only its SHA-256 is stored, the URL carries nothing else, and it expires a day after the last
  slot (AB-2). The SMS has no personal data. (IL6, I3)
- **I4 One open interview** per application (proposed, reschedule requested or confirmed). (IL7, I4)
- **I5 The link page** shows job title, company, place, slots, the confirmed slot, the deadline and whether an apology is still
  possible, and nothing about the candidate. (IL9, I5)
- **I6 Bad links.** An unknown, expired or malformed token answers the same 410 `link_invalid` on every link route. (IL10, IL11d, I6)
- **I7 Picking a slot** confirms the interview and moves a shortlisted application to `interview_scheduled`, with history written
  as the candidate. With one slot, `confirm` needs no index; with more, the candidate must pick. A confirmed interview is not
  re-picked; a slot that has passed or a passed deadline is refused. (IL11-IL16, I7)
- **I8 Another time / decline.** The candidate may ask for another time (with a suggestion) or decline an invitation; declining leaves
  the application where it was. The company is notified each time. (IL12, IL15, IL17)
- **I9 Apology.** After confirming, cancel is free until 2 hours before (AB-1, AB-3); after that the link refuses with
  `apology_window_closed`. (IL20)
- **I10 The company cancels** an open interview and may propose again. A confirmed candidate gets an SMS; others do not need one.
  Cancelling twice is refused. (IL25-IL30, I10, I11)
- **I11 SMS after commit.** The SMS goes out only after the transaction commits; a failure keeps the interview, answers
  `sms: "failed"` and marks the notification failed. Only the company's own notifications from the last 10 minutes can be marked.
  (IL8, IL18, I11)
- **I12 Attendance** only for a confirmed interview of the caller's company, only after its start (AB-5, AB-10, 422 otherwise), and
  only once. (I9, I13; 012 tests)
- **I13 Absence reply.** A no-show sends a reply link; the window is 48 hours; the candidate answers once with one of attended,
  company_changed, emergency, other (and an optional note). (IL21-IL24, I12)
- **I14 No quota penalty** for any absence (AB-7). (I14)
- **I15 Audit.** Every proposal, candidate action, cancellation and attendance mark writes an audit row. (IL19, IL30)
- **I16 Public routes.** Exactly the four link routes are public; every other route still needs a token (default deny, A13).

## Not in this batch

- The web pages behind `/i/<token>` and `/a/<token>` (frontend work).
- Reminders before the interview and closing unanswered absences on time: scheduled jobs, batch 7
  (`app.close_expired_absences` exists since migration 012).
- Absence review for admins (AB-8) uses `app.admin_candidate_absences` from migration 012; its admin screen comes with the admin hub.
