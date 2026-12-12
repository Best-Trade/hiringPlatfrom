# Batch 17: the new employee's documents

| #   | Criterion                                                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------------- |
| E92 | An employee hired through the platform uploads each requested document from `/me/onboarding` (PDF, JPG, PNG, 5 MB).    |
| E93 | The company requests a document, downloads it (logged), accepts it or rejects it with a reason. A department manager cannot open a sensitive one. |
| E94 | A file the database no longer points at (retention purge, replaced upload, deletion request) is deleted from storage by the scheduled Worker (migration 031). |

Not covered: an employee added from outside the platform has no account to upload from; virus scanning of uploaded files.

## The CV (migration 032)

| #   | Criterion                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------- |
| E95 | A candidate keeps one CV on `/me/profile` (replace, delete). A company downloads it from the applicant page only from the shortlist on, as owner or recruiter; each download shows under "who saw my data". |

The CV is stored, not read: nothing extracts facts from it yet.
