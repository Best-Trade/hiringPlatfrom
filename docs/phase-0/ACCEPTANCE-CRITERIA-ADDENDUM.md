# Acceptance Criteria Addendum

Date: 2026-12-06 · Status: **proposal for owner approval. Phase 1 is not started.**

Closes `PROJECT-AUDIT.md` §8: the 29 operations that had no acceptance criteria, plus multi-apply and the absence flow. Each criterion is written to be **tested** (a failing test first). Where a number or rule is not in the specifications, it is marked **[DECIDE]** and appears in `DECISION-REGISTER.md`; I did not invent it.

Sources: `x-roles` and descriptions in the OpenAPI files; owner decisions C1–C9 (`DEVELOPER-HANDOFF.md` §4); v5 rules page. "Cross-tenant" always means: a token of company A acting on data of company B.

**Release split of the 29 operations** (owner decision: phases 2–4 outside the initial release; payment gateway deferred):

| Group | Operations | Count |
|---|---|---|
| **Pilot (initial release)** | `staffLogin`, `refreshSession`, `logout`, `listCompanyJobs`, `getCompanyJob`, `closeJob`, `getJobShareLinks`, `markAttendance`, `listCompanyAppeals`, `resolveAppealAsCompany`, `createCompany`, `revertAdminAction`, `resolveAppealAsAdmin`, `listDeletionRequests`, `listComplaints`, `updatePlatformSettings`, `getAuditLogAdmin`, `listJobTitles`, `listSkills`, `getSectorStats`, `setPreferredCategories` | 21 |
| **Deferred: payment gateway** | `paymentWebhook` | 1 |
| **Outside initial release: phase 2 voice/AI-pilot rating** | `inviteToVoiceInterview`, `getTask`, `submitTask`, `getBlindRatingQueue`, `submitBlindRating`, `getAgreementReport`, `transcriptionWebhook` | 7 |

Common criteria that apply to **every** operation (not repeated below):
**CC-1** no token → 401; wrong actor type → 403 (per `x-roles`). **CC-2** `company_id`, `candidate_id`, `user_id` in body, query or header are ignored. **CC-3** cross-tenant ids return 404, never 403 and never data. **CC-4** malformed input → 400 with a stable `code` and an Arabic message. **CC-5** every state change writes one `audit_log` row (actor, entity, reason where relevant). **CC-6** no phone, email, OTP or token appears in logs.

---

## 1. Pilot operations (21)

### 1.1 Authentication and sessions

| Op | Criteria |
|---|---|
| `staffLogin` `POST /auth/staff/login` | **L1** valid email+password returns a token pair whose claims carry only actor type and id (no role, no `company_id`); the role is read from the database on each request. **L2** wrong email and wrong password return the **same** 401 body and similar timing (no account enumeration). **L3** N failed attempts lock the account for a period, then a correct password still fails until the lock ends **[DECIDE N and period]**. **L4** an `admin`/`senior_admin` account additionally requires a valid TOTP; without it 401 even with the right password. **L5** a deactivated staff or admin account cannot log in and its existing access tokens stop working on the next request (active-account check; today missing). **L6** the password hash is never returned or logged. **L7** hash algorithm chosen by the Workers/Node measurement (TD-23). |
| `refreshSession` `POST /auth/refresh` | **R1** returns a new pair and invalidates the old refresh token. **R2** reusing an old refresh token revokes the **whole session** and returns 401 `invalid_refresh` (theft detection, as the spec states). **R3** an expired or unknown token gives the same 401. **R4** the new access token has `exp`, `iss`, `aud`. **R5** concurrent double refresh with the same token: exactly one succeeds. *(Existing tests B10 cover R1–R2.)* |
| `logout` `POST /auth/logout` | **O1** revokes the whole session; 204. **O2** an unknown or already-used token returns the **same** 204 (no information). **O3** the refresh token no longer works afterwards (B11). |

### 1.2 Company: jobs

| Op | Criteria |
|---|---|
| `listCompanyJobs` `GET /company/jobs` | **J1** returns only the caller's company jobs. **J2** `dept_manager` sees only jobs assigned in `staff_job_access`; owner and recruiter see all. **J3** `?status=` filters by `JobStatus`; an invalid value → 400. **J4** a candidate token → 403. **J5** with no context the query returns `[]` (fail closed). |
| `getCompanyJob` `GET /company/jobs/{id}` | **G1** own job → 200 with the `Job` schema. **G2** another company's job and a non-existent id → identical 404. **G3** a `dept_manager` not assigned to it → 404. **G4** includes draft and closed jobs (unlike the public view). |
| `closeJob` `POST /company/jobs/{id}/close` | **C1** owner/recruiter only; `dept_manager` → 403. **C2** status becomes `closed`; every **open** application on the job receives the automatic reply `job_closed` (queued after commit, one notification per application). **C3** closing twice is idempotent (200, no duplicate notifications). **C4** applications already decided are untouched. **C5** the job disappears from the public listing immediately. |
| `getJobShareLinks` `GET /company/jobs/{id}/share-links` | **S1** returns one ready link per channel with UTM parameters (source = channel, campaign = job). **S2** the links contain no company or candidate personal data. **S3** only for a **published** job; a draft or rejected job → 409 **[DECIDE: status]**. **S4** cross-tenant → 404. |

### 1.3 Company: interviews, appeals

| Op | Criteria |
|---|---|
| `markAttendance` `POST /company/interviews/{id}/attendance` | See §3 (absence flow) AB-5…AB-8. Body `{attended:boolean}` only; owner/recruiter; cross-tenant → 404. |
| `listCompanyAppeals` `GET /company/appeals` | **P1** only appeals on the caller's company's applications. **P2** the candidate's identity is shown only as far as the application already allows (no phone/email before shortlist). **P3** sorted oldest-unresolved first; pagination by cursor. |
| `resolveAppealAsCompany` `POST /company/appeals/{id}/resolve` | **Q1** body validates against `AppealResolution`. **Q2** a resolved appeal cannot be resolved again (409). **Q3** the candidate is notified; the application's evidence/decision history records the outcome. **Q4** the AI/matching result is never altered by the resolution; only a human decision is recorded (invariant: AI never changes a stage). **Q5** cross-tenant → 404. |

### 1.4 Admin

| Op | Criteria |
|---|---|
| `createCompany` `POST /admin/companies` | **A1** admin or senior admin only; staff/candidate → 403. **A2** creates the company in a **non-verified** state; verification is a separate decision (`decideCompanyVerification`). **A3** `owner_email` creates an owner invitation, not a password; no credential is returned or logged **[DECIDE: invitation mechanism]**. **A4** duplicate name/email → 409. **A5** audit row written. **A6** a new company starts with no subscription privileges beyond the trial rules. |
| `revertAdminAction` `POST /admin/actions/{id}/revert` | **V1** **senior_admin only**; plain admin → 403. **V2** reverts only action types that are reversible; others → 422 **[DECIDE: list]**. **V3** the original `admin_actions` row is never edited or deleted; a **new** audit/action row records the reversal and the reverter. **V4** reverting twice → 409. **V5** the target entity returns to its prior state (tested per reversible type). |
| `resolveAppealAsAdmin` `POST /admin/appeals/{id}/resolve` | Same as Q1–Q4, plus **W1** an admin can resolve appeals in any company; **W2** the resolution and reason are audited; **W3** the reporter or reviewing staff identity of other parties is not revealed to the company. |
| `listDeletionRequests` `GET /admin/deletion-requests` | **D1** admin only. **D2** shows request id, status, age, **no personal data beyond what the processing needs**. **D3** requests older than the legal limit are flagged **[DECIDE: limit]**. **D4** read access is audited. |
| `listComplaints` `GET /admin/complaints` | **K1** admin only. **K2** the **reporter's identity is hidden** from companies and shown to admins only. **K3** filter by status; oldest and overdue first (`escalate_overdue_reports` marks overdue). **K4** read of reporter identity is audited. |
| `updatePlatformSettings` `PATCH /admin/settings` | **T1** **senior_admin only**. **T2** only known keys are accepted; unknown key → 400; each value is range-checked **[DECIDE: ranges]**. **T3** every change writes an audit row with old and new value. **T4** the weekly quota key accepts **5** as the pilot value (decision C2) and is applied from the **next** weekly period, not retroactively. **T5** retention settings are shown as "not legally confirmed" until the owner marks them. |
| `getAuditLogAdmin` `GET /admin/audit-log` | **U1** admin only; cursor pagination (`Cursor`). **U2** filters by actor, entity, company and date. **U3** read-only: no UPDATE/DELETE path exists for any role (suite check A11). **U4** phones/emails are masked in the payload. **U5** reading the log is itself audited. |

### 1.5 Catalog, sector and candidate preferences

| Op | Criteria |
|---|---|
| `listJobTitles` `GET /catalog/{category}/job-titles` | **I1** public (no token). **I2** returns only **approved** titles plus the fixed "غير ذلك" entry; items seeded `approved=false` are never shown (U-09). **I3** unknown category → 404. **I4** cacheable by the edge (it is not per-user). |
| `listSkills` `GET /catalog/{category}/skills` | Same as I1–I4 for skills. |
| `getSectorStats` `GET /sectors/{category}/stats` | **X1** public. **X2** salary figures are the **median** of minimum and of maximum **separately** (C3), net by default; `?basis=gross` allowed. **X3** returned only when there are **≥ 10 jobs in the last 90 days**; otherwise a "not enough data" response with **no numbers**. **X4** most-requested skills are returned from published jobs only. **X5** no company is identifiable. **X6** a fixed fixture (11 jobs with known salaries) returns the exact median in a test; the old p10/p90 behaviour must fail it. *(The statistics **UI** is deferred; the endpoint is in scope because the sector page needs it.)* |
| `setPreferredCategories` `PUT /me/preferred-categories` | **F1** candidate only; `categories` has 0–2 items (3 → 400). **F2** it is a **display preference only**: applying to any category is never blocked by it (C4). **F3** the two **main fields** can change **once per 30 days**; a second change inside the window → 409 with the date it unlocks **[DECIDE: is this endpoint the "main fields" or only the display preference; C4 vs v5, see D-04]**. **F4** the 14-day exploration field follows the same quota **[DECIDE]**. **F5** idempotent for an identical body. |

---

## 2. Multi-apply (C9) — included in Phase 1

There is **no operation** for it in the four OpenAPI files. Proposal (needs the owner's approval of the shape): `POST /me/applications/batch`. Rules from the owner decisions are marked **[C9]**, **[C1]**, **[C2]**; rules not in the specifications are **[DECIDE]**.

| ID | Criterion |
|---|---|
| MA-1 | Request: 1…N items `{job_id, idempotency_key, consent: {text_version, policy_version, accepted_at}, answers[]}`. N ≤ the candidate's **remaining weekly quota** and ≤ a maximum **[DECIDE: maximum per call]**. |
| MA-2 | **[C9] Consent is per application**: an item with a missing or non-current consent text is rejected **individually**; the consent text id and the privacy-policy version are stored **on each application** (v5 rules). |
| MA-3 | **[C9] Each job's screening questions are answered separately**; an item missing a mandatory answer (including the mandatory yes/no for "uncertain" requirements, C6) fails alone with the missing question ids. |
| MA-4 | **[C9] Partial success**: the response lists every item with its own status (`created`, `duplicate`, `rejected`, `quota_exceeded`, `job_closed`). One bad item never rolls back the others. HTTP status is 200 with per-item results (not an error) **[DECIDE: 200 vs 207]**. |
| MA-5 | **[C9] Idempotency**: the same `idempotency_key` replayed returns the **original** result and creates nothing new; the same key with a **different** payload → 409. Keys are scoped per candidate. |
| MA-6 | **[C2] Quota 5 per week** (editable setting; Saturday 00:00 Cairo time). An application is **charged when delivered**; a failed delivery or failed edit is not charged; withdrawing does not refund. In a batch of 5 with quota 3 left: exactly the first 3 (in request order) are accepted, 2 get `quota_exceeded`; none is charged twice. |
| MA-7 | **[C1] Never locked by a percentage or by missing requirements.** A candidate who fails a must-have still applies; the company later sees the **warning flag**. The candidate sees per-requirement status and **no aggregate number**. |
| MA-8 | Duplicate application to the same job (already applied) → item `duplicate`, no charge. |
| MA-9 | Each accepted application writes its own status history and audit rows; AI matching starts **after commit** through the queue; **no application changes stage automatically**. |
| MA-10 | Concurrency: two simultaneous batches from one candidate never exceed the quota (database-level guard; tested with 20 parallel requests). |
| MA-11 | Cross-tenant: a batch naming jobs of different companies is allowed (candidate-side), but each company sees only its own applications (RLS test). |
| MA-12 | Applying to ≥ 1 job requires a verified phone session; an expired session → 401 for the whole call (nothing partial). |
| MA-13 | Candidate UI (phase 4 of this work): a per-job review step, per-job consent checkbox **not pre-ticked**, a result screen showing each outcome; **no percentage** appears anywhere on candidate routes. |

---

## 3. Absence and apology flow (C5)

Source: C5 and the v5 rules page. Operation `markAttendance` exists; the candidate apology and the candidate answer do **not** exist in OpenAPI (proposal below, needs approval).

| ID | Criterion |
|---|---|
| AB-1 | **Candidate apology.** A candidate who confirmed an interview can apologise **free, by SMS link, until 2 hours before** the interview; after that moment the link is refused with a clear message (Cairo time boundary tested at −2h00m00s and −1h59m59s). Proposed op: `POST /public/interview-links/{token}/apology`. |
| AB-2 | The SMS link token is random, **only its hash is stored**, single-purpose, expires with the interview, and carries **no personal data in the URL**. |
| AB-3 | An apology **never costs quota** and never changes the application stage; the company is told the interview is cancelled by the candidate. |
| AB-4 | An apologising candidate may be offered a new slot; rescheduling is the company's action and is audited. |
| AB-5 | **Marking no-show** (`markAttendance` with `attended=false`) is allowed **only if the candidate had confirmed** the interview; otherwise 422. |
| AB-6 | **Candidate answer within 48 hours.** After a no-show mark, the candidate receives an SMS link to explain; the response window is **48 h** from the mark; after that the record is closed without an answer. |
| AB-7 | **No quota penalty** for absence, in any case (replaces the v4 "3 absences = quota 3", D-19). |
| AB-8 | **Unapologised absences are recorded** (count and dates) for **later review** by an admin; the record is **not** used for any automatic restriction. |
| AB-9 | **A company's opinion about an absence is never shown to other companies**; a test reads the absence data as company B and gets nothing about company A's marks. |
| AB-10 | Attendance can be marked only for an interview of the caller's own company and only after its start time; `attended=true` after the interview is fine, a mark before the start → 422. |
| AB-11 | Timezone: all boundaries are evaluated in Africa/Cairo (including the DST changes); tests use fixed clocks. |
| AB-12 | All steps are audited; SMS sends go through the provider interface, with synthetic recipients only in Preview. |

---

## 4. Not in the initial release (criteria drafted for later)

| Op | Group | One-line criterion to carry forward |
|---|---|---|
| `paymentWebhook` | payment gateway (deferred) | Signed with the provider signature, idempotent per event id, never trusts amount from the body, writes `subscription_payments`; unsigned → 401. Needs provider choice (U-07). |
| `inviteToVoiceInterview` | phase 2 | Only for jobs with `track=pilot`, and only for applicants who passed the basic requirements or have `insufficient_evidence`; one SMS invite; not for all applicants (spec text). |
| `getTask`, `submitTask` | phase 2 | Candidate sees the practical task and expected time and the scoring method; one submission per application; answer stored as evidence with its source. |
| `getBlindRatingQueue`, `submitBlindRating`, `getAgreementReport` | phase 2 | `pilot_rater` sees answers **without** the AI score and without the other rater's score; ratings immutable after submit; the agreement report is admin-only. |
| `transcriptionWebhook` | phase 2 | Provider-signed, idempotent, size-limited; stores text under the answer; no recording content in logs. |

---

## 5. Separation: approved versus proposed

| Item | Status | Where it came from | Effect on Phase 1 |
|---|---|---|---|
| C1–C9, quota 5, median, `/company`, multi-apply in, deferrals | **Approved** by the owner (message of 2026-12-06), C1 percentage reading **pending explicit confirmation** | Owner decisions; v5 rules page | Build |
| G1 loading/empty/error/success states, G2 Arabic RTL, G3 360 px/44 px targets | **Proposed** in `ACCEPTANCE-CRITERIA.md`; I apply them as **engineering defaults** (cheap, reversible) but do not call them approved | `ACCEPTANCE-CRITERIA.md` | Used, flagged |
| G4–G7 (no % to candidates, no lock, three separate scores, no pre-ticked consent) | Proposed in the file, but **identical to approved invariants** (C1, consent rules) | | Build as invariants |
| G8–G10 | Proposed, **not approved** | | **Not built** until approved |
| Screens 17–24 criteria (quota, subscription, verification, report, billing, hidden job, report candidate, admin screens) | **Proposed** | `screens-growth/*` | Several pilot features (quota, manual subscription, verification, reporting and auto-hide, admin queues) depend on these screens; their **UI is built only after approval** (DR-05). Their API/database behaviour is already covered by approved decisions and `004` tests |
| `TRUST-SAFETY-SPEC.md` | **Draft**; `004` already implements part | | **Not auto-approved.** Only items repeated in approved decisions are built; the rest wait |
