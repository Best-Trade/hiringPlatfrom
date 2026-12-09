# Phase 4, batch 1: the candidate's screens

Status: built on `phase-4/candidate-screens` (from `phase-3/core-backend`). Code: `apps/web/app/login`, `app/jobs/[slug]`,
`app/jobs/[slug]/apply`, `app/me/applications`, `app/session/refresh`, and `apps/web/lib` (`candidate.ts`, `session.ts`, `phone.ts`,
`safe-path.ts`). Tests: `apps/web/e2e/candidate.spec.ts`, `units.spec.ts`, and the page checks in `smoke.spec.ts`
(360 px phone and desktop). The tests run against a stand-in API (`e2e/fake-api.mjs`), not the real one.

Every screen uses only operations that already exist and pass their tests in Phase 3: `requestOtp`, `verifyOtp`, `refresh`, `logout`,
`getPublicJob`, `getApplyForm`, `grantConsent`, `createApplication`, `listMyApplications`, `withdrawApplication`, `getMyApplicationQuota`.

## Screens

| Screen | Route | Reference |
| --- | --- | --- |
| Sign in with the phone (number, then code) | `/login` | growth/00-Login |
| Job page (facts, schedule, salary, typical response time) | `/jobs/{slug}` | v5/04-Details, 12-MobileDetails |
| Apply (confirm requirements, company questions, consent, send) | `/jobs/{slug}/apply` | v5/05-Experience, 06-UnmetBasic, 13-MobileForm |
| My applications (status, quota, withdraw) | `/me/applications` | v5/MyApplications |

Not in this batch: profile and CV (needs file upload, Phase 5), multi-apply screen (03-Multi), absence page (17), appeal, settings.

## How the session works

The browser never talks to the API. The web server does, with the candidate's token kept in two httpOnly cookies (`hp_at` access,
`hp_rt` refresh; Secure in production, SameSite=Lax). Page scripts cannot read them. Cookies can be written only in a server action
or a route handler, so a page that finds no access token goes to `/session/refresh?next=...`, which renews it and comes back; a
refresh token the API refuses ends the session. "Where to go after sign-in" is accepted only as a path on this site.

Known limit: two requests that renew at the same moment would use the same refresh token twice, and the API treats reuse as theft
and ends the family. Renewal happens only on a page navigation, so this needs two tabs opened in the same second after expiry.

## Criteria (each has a test in `candidate.spec.ts` unless noted)

- **S1** Sign-in takes an Egyptian mobile number in any way people type it (Arabic digits, +20, spaces) and refuses anything else before
  sending it (`units.spec.ts`). A wrong code and "too many requests" show the API's Arabic message and keep the number.
- **S2** The session is in httpOnly cookies; no token appears in the page or in `document.cookie`.
- **S3** An expired access token is renewed without asking again; a refused refresh token ends the session and goes to sign-in.
- **S4** `next` cannot leave the site (`units.spec.ts` and an end-to-end case with `//evil.test`).
- **S5** A page that needs sign-in sends a visitor to `/login?next=` and back.
- **J1** The job page shows place, type, schedule, salary (only if the company shows it) and the typical response time (only if the API
  has real data). The API's `fit_hint` (with a match score) is sent on purpose by the stand-in; no percentage, score or "suits you"
  text reaches the page (rule C1).
- **J2** A closed job says so; an unknown job is a 404.
- **A1** Consent is never pre-ticked; without it nothing is sent. It is recorded for the version the candidate saw.
- **A2** Missing answers are named and the questions are marked (aria-invalid); the API's own problem ids are marked too.
- **A3** "No" to a requirement does not block applying (C6).
- **A4** Already applied, and weekly quota used up, are explained and show no form.
- **A5** One idempotency key per opened form, so a second press of the send button cannot create a second application (MA-5).
- **M1** An empty list says what to do next. **M2** Withdrawing asks first and says the quota does not come back.
- **G** Every page: Arabic, right to left, self-hosted font, no horizontal scroll at 360 px, touch targets of at least 44 px, nothing
  loaded from another origin (`smoke.spec.ts`).

## Needs a decision or a later batch

- The accessibility target (U-06) is not decided; the screens follow the basics (labels, focus rings, roles, contrast of the main colours)
  but no audit was done.
- Text of errors from the API is shown as the API sends it (`message_ar`); a few codes may need friendlier wording after a read-through.
- No real SMS, no real API in these tests. A run against the Preview API is still to do after migrations 018 to 026 are applied there.
