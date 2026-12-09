# Phase 4, batch 4: team management and hire results (company side)

Criteria first. Both screens are built from `specs/openapi/openapi.yaml` (`/company/team`, `/company/hire-results`,
`/company/hire-outcomes/{id}`). **The real API does not have these routes yet** (Phase 3 exit check, section C: after the pilot), so on
Preview they answer 404. The screens say "not available yet" in that case, and are tested against the stand-in API only.

Spec gaps, decided here and to be confirmed when the API is built:
- `GET /company/team` has no response schema. The page expects a list of `{ id, name, email, role, status: invited|active|disabled }`.
- `GET /company/hire-results` gives only `decision_id`, `due_at`, `result` per row (no candidate or job name), so rows show the due date and the result.
- Quality ratings (optional in `HireOutcomeInput`) are left out of the form for now.

## Team (owner only)

- **E33 List.** `/employer/team` lists each member: name, email, role (recruiter / department manager / owner), state (invited / active /
  disabled). Four states: loading error, empty, list, "owner only". A 404 from the API shows "not available yet".
- **E34 Invite.** Email, role (recruiter or department manager) and, for a department manager, the jobs they may see. The page checks
  the email shape and the role before sending; nothing typed is lost. Success says the invitation was sent.
- **E35 Refusals.** "Email already used" and "team limit of the plan reached" are shown in Arabic; anything else says it could not be done.

## Hire results (owner and recruiter)

- **E36 Results.** `/employer/hire-results` shows the counts per result and each hire with its due date. The result label is the API's
  `result` only; the page never works out "success" itself (retained is not the same as successful).
- **E37 90-day check.** A hire whose result is still pending offers the check: still employed? Then probation passed? targets met?
  If not employed: who ended it and why. Objective questions first, an optional note (up to 1000 characters).
- **E38 Check rules.** Still-employed is required; "no" needs who ended it; "yes" needs probation and targets answers. Broken rules are
  named before sending.
- **E39 Roles.** A department manager sees "owner and recruiter only" on the list.
- **E40 Menu.** The company menu links to both pages.
