# Batch 8: privacy, reports, company leads and the admin queues behind them

Checked in the browser against the stand-in API (`apps/web/e2e`).

| #   | Criterion                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------ |
| E53 | A signed-in candidate sees which company looked at their data, what it did and when.                               |
| E54 | The candidate downloads a copy of their data as `my-data.json`.                                                    |
| E55 | The candidate appeals about one of their applications; an incomplete appeal is refused and what was typed is kept. |
| E56 | A deletion request needs a ticked confirmation and shows the date it will be done by.                              |
| E57 | A signed-in candidate reports a job with a reason.                                                                 |
| E58 | A company with no account leaves its details; a wrong phone number is refused and the rest is kept.                |
| E59 | An admin decides an open report with a written reason.                                                             |
| E60 | An admin accepts or rejects an appeal with a written answer.                                                       |
| E61 | A senior admin executes a deletion request after ticking a confirmation.                                           |
| E62 | The candidate edits their profile and confirms or deletes a fact about them.                                       |
| E63 | The candidate withdraws a consent only after ticking that it is final.                                             |
| E64 | A senior admin changes a numeric platform setting.                                                                 |
| E65 | An admin reads the audit log, 50 entries a page.                                                                   |
| E66 | An admin sees what the scheduled jobs did.                                                                         |

Not here: verification decisions and subscriptions (the API has no list of companies for admins), and data
correction appeals and correcting a fact's value (each fact type needs its own form).
