# Phase 4, batch 4: the candidate's SMS pages (interview link and absence reply)

Written before the code; every line has a test named with its id. Candidate side, no sign-in: the token in the address is the only
credential (API: `GET/POST /v1/links/interviews/{token}`, `/v1/links/absences/{token}`; Phase 3 batch 6, migrations 012 and 021).
The SMS texts send `{WEB_BASE_URL}/i/{token}` and `{WEB_BASE_URL}/a/{token}`, so those are the two addresses.

Not in this batch: multi-apply (03-Multi), appeals, settings and privacy requests, profile and CV (Phase 5 upload).

## Rules for both pages (K)

- **K1 Bad link.** A token of the wrong shape, an unknown one and an expired one all give the same real 404 page with one Arabic message
  ("the link ended or is wrong"). The page never says which of the three it was, so tokens cannot be probed.
- **K2 Nothing leaks.** No cookie is set, the page is `noindex`, `referrer` is `no-referrer`, the response is not cacheable, and no
  request goes to another origin.
- **K3 No made-up data.** Only what the API sends is shown. No match percentage, no company contact detail, no other candidate's data.
- **K4 Four states** where there is a list or a send: loading is the server render itself; empty does not occur; error (API unreachable)
  says "try again" with a retry link; data.
- **K5 Mobile.** 360 px, right to left, 44 px touch targets, no horizontal scroll (the smoke test covers both pages).
- **K6 Refusals in Arabic.** An API refusal is shown in Arabic next to the form, and the page shows the state as it is now.

## Interview page `/i/{token}`

- **I1 View.** Job title, company name, place, and the status in Arabic. Times are shown in Cairo time with Arabic digits.
- **I2 Choose a time.** While the interview is `proposed` (or `reschedule_requested`) the proposed times are a radio list and a confirm
  button. Nothing chosen is refused on the page ("choose a time first"), and the API is not called. A single proposed time is
  pre-selected. The confirm deadline is shown when there is one.
- **I3 Confirmed.** After confirming the page shows the chosen time and place and says the company was told.
- **I4 Reschedule.** From `proposed` the candidate may say the times do not suit, with an optional suggestion of up to 500 characters.
  The page then says the company was told; the times stay on the page, so the candidate may still choose one.
- **I5 Decline.** From `proposed` or `reschedule_requested` the candidate may decline, behind a confirmation, with an optional reason
  (500). Afterwards the page shows "you declined" and no buttons.
- **I6 Apology.** A confirmed interview shows the apology (free, no quota effect) behind a confirmation, with an optional reason, only
  while the API says `can_apologize`. When it is false the page says the apology window is closed and to call the company.
- **I7 Dead states.** Cancelled by the company, cancelled by the candidate, attended and no-show show the status and no buttons.
- **I8 Refusals.** Deadline passed, time already passed, not open any more, and a time that is not in the list are shown in Arabic.

## Absence page `/a/{token}`

- **B1 View.** Job title, company, the interview's date, the last day to answer, and the reassurance the SMS gives: the answer does not
  touch the weekly application quota.
- **B2 Answer.** Four answers in Arabic (I attended, the company changed it, an emergency, other) and an optional note of up to 500
  characters. Nothing chosen is refused on the page. A sent answer shows "your answer is saved" and no form.
- **B3 Answered.** Opening the link after answering shows the saved state and no form.
- **B4 Closed.** After the window the page says the time to answer ended, and shows no form.
- **B5 Refusals.** Already answered and window closed are shown in Arabic if they happen between opening and sending.
