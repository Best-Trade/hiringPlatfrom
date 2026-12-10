# Batch 9: the admin's company list

Adds `GET /v1/admin/companies` (the newest 200, with the first owner and today's subscription state) and the screen
`/admin/companies/all`.

| #   | Criterion                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------ |
| E67 | An admin records the verification call and decides a pending company; "verified" is refused without a passed call. |
| E68 | An admin starts a trial or records a manual payment for a company.                                                 |
| E69 | An admin makes a new password link for a company's owner; the link never appears in the address.                   |

Not here: opening the verification documents (file storage is not built yet).
