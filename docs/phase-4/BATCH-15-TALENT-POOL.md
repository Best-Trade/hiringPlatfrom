# Batch 15: the talent pool

Screen `docs/product/source/1-Core/screens/TalentPool`.

| #   | Criterion                                                                                                |
| --- | -------------------------------------------------------------------------------------------------------- |
| E86 | An owner or recruiter lists the company's pool, searches it, rates and files people, and removes them.   |
| E87 | A candidate agrees, per company they applied to, to be kept; only by ticking, after reading the wording. |

A company saves an applicant from their page, and only if they agreed. Withdrawing the consent removes the entry at once
(the database does this). The pool is available on plans with `talent_pool_enabled`.

**Database:** migration 029 adds the consent wording, as a **draft** the legal review has to confirm. It must be applied to
Preview before a candidate can agree there.

Not here: inviting someone from the pool to a job (needs messaging), search in plain language, and Excel export.
