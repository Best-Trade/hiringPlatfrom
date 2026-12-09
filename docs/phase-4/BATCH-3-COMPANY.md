# Phase 4, batch 3: company screens (job form, shortlist, interviews, dashboard and the rest)

Written before the code; every line has a test named with its id. Continues `BATCH-2-COMPANY.md` (E1-E10).

## Create and edit a job

- **E11 Create.** `/employer/jobs/new`: category, title, description, city, area, employment type, workplace, days and hours, shift,
  salary (min, max, net or gross, structure, show in ad), confidential, shortlist size, up to 5 must-have and 5 nice-to-have
  requirements (a must-have can be marked "not sure I can check it", C6), up to 5 screening questions. Saves a draft and opens it.
- **E12 Field errors.** The API answers a generic 400 for any broken rule, so the form checks the same rules first (limits of
  `modules/jobs/schemas.ts`) and names the wrong field next to the field. Nothing typed is lost. Arabic digits are accepted in numbers.
- **E13 Refusals.** The API's own refusal (plan limit, subscription, verification) is shown in its Arabic words.
- **E14 Edit.** `/employer/jobs/{id}/edit` shows what was saved. A published job warns that a change of requirements or salary sends
  it back to review. A closed job cannot be edited.
- **E15 Roles.** A department manager sees "look only" instead of saving.

Known gap: there is no endpoint to list approved job titles (S6), so the form keeps the job's existing title id and sends none for a new job.

## Shortlist, contact, bulk moves

- **E16 Shortlist.** `/employer/jobs/{id}/shortlist`: full names, status, requirement checks as the candidate answered them (scores are
  pending). Four states.
- **E17 Contact (T6).** The contact box appears from the shortlist on; opening shows the phone and email on the page. A department
  manager sees "look only".
- **E18 Bulk move.** Tick applicants on the job page and move them together. Each is judged on its own: the page says how many moved and
  how many could not. An undo button is offered for the 30 seconds the API allows.
- **E19 Bulk checks.** Nothing ticked is explained; a bulk reject without a reason from the fixed list is not sent.
- **E20 Undo.** An expired or used undo is explained in Arabic.

## Interviews and the final decision

- **E21 Propose.** From the shortlist on, up to 3 time slots (Cairo time, each 4 hours at most, in the future) and a place. The candidate
  chooses by SMS link. The page then shows the interview as waiting for the candidate, and offers no second proposal while one is open.
- **E22 Slot checks.** Slots in the past, longer than 4 hours, or with no place are explained before sending.
- **E23 Cancel.** An open interview can be cancelled; "the SMS did not arrive" tells the person to cancel and propose again.
- **E24 Attendance.** A confirmed interview is marked attended or no-show; refusals ("not confirmed", "not started") are explained.
- **E25 Decision.** Hired (start date required), offer declined, rejected (reason from the fixed list). After the shortlist only.

## The rest of the company screens

- **E26 Dashboard.** Action items with their links, and the figures with the baseline when it exists. A figure the API has no measurement
  for is said to be missing ("not enough measurement yet"), never filled in. A department manager sees "owner only".
- **E27 Subscription.** Plan, live status, period end, limits; stopping renewal behind a confirmation; a lapsed subscription says what it means.
- **E28 Verification.** State, documents, request button; "documents incomplete" explained. (Uploading documents needs the file service, Phase 5.)
- **E29 Hidden jobs.** The number of reports only (never who), the reply deadline, a reply of at least 10 characters.
- **E30 Appeals.** List with the deadline and overdue mark; accept or reject with a note.
- **E31 Audit log.** Who did what and when, paged; the end of the list is said.
- **E32 Menu.** The company menu is on every company page once signed in, and not on the sign-in page.
