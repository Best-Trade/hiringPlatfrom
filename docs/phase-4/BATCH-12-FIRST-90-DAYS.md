# Batch 12: offers and new employees (first 90 days, part 1)

Screens `H90Offer`, `H90OfferAccept`, `H90Employees`, `H90Onboarding` and `H90Probation` of `docs/product/source/3-First-90-Days`. API: module `post-hire`
(`specs/openapi/openapi-post-hire.yaml`); the rules are migration 002. No database changes.

| #   | Criterion                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------- |
| E75 | An owner or recruiter drafts an offer for an applicant, sees the letter as they type, sends it, and can withdraw it.   |
| E76 | The candidate opens the offer link with no login and accepts or declines it once. Accepting makes the employee record. |
| E77 | New employees are listed with their stage and next step; one hired outside the platform can be added.                  |

| E78 | Onboarding: tasks are ticked and added; the company's template makes the list for each new employee. |
| E79 | Probation: reviews at days 30, 60 and 90, then one final decision (ending needs a reason). |

Not yet: the employee uploading documents, and the company opening them (needs file storage and the candidate's side).

The offer message needs the WhatsApp template `job_offer` (`docs/phase-4/WHATSAPP.md`). While messaging is off, an offer is
recorded and the screen says the message did not go out.
