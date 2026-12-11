# Batch 12: offers and new employees (first 90 days, part 1)

Screens `H90Offer`, `H90OfferAccept` and `H90Employees` of `docs/product/source/3-First-90-Days`. API: module `post-hire`
(`specs/openapi/openapi-post-hire.yaml`); the rules are migration 002. No database changes.

| #   | Criterion                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------- |
| E75 | An owner or recruiter drafts an offer for an applicant, sees the letter as they type, sends it, and can withdraw it.   |
| E76 | The candidate opens the offer link with no login and accepts or declines it once. Accepting makes the employee record. |
| E77 | New employees are listed with their stage and next step; one hired outside the platform can be added.                  |

Not yet: onboarding items and documents, probation reviews and the decision (part 2).

The offer message needs the WhatsApp template `job_offer` (`docs/phase-4/WHATSAPP.md`). While messaging is off, an offer is
recorded and the screen says the message did not go out.
