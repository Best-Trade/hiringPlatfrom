# Batch 13: paid internships, part 1

Screens `INSetup` and `INProgram` of `docs/product/source/4-Internships`. API: module `internships`
(`specs/openapi/openapi-internships.yaml`); the rules are migration 003.

| #   | Criterion                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E80 | A company sets up an internship in a program: stipend, mentor, a learning plan of three outcomes or more, an entry task. It publishes only after committing to pay and supervise. |
| E81 | The public page lists a program's places with their pay. Before launch it does not exist.                                                                                         |

An admin opens programs at `/admin/internships`.

**Database:** migration 027 lets the API insert programs (only an admin passes the existing policy). It must be applied to
Preview before the admin form works there.

## Part 2: applying and following

Screens `INMy` and `INTracker`. No database changes.

| #   | Criterion                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------- |
| E82 | A candidate applies with a few lines and the entry task, accepts the terms, confirms a payment arrived, and hands in work. |
| E83 | The company reads applicants and accepts, shortlists or rejects them.                                                      |
| E84 | The company reviews work, marks payments paid, writes the mentor's reviews and ends the internship with an outcome.        |

Not yet: the intern's feedback form, attaching a proof of payment, and the admin's internship reports. The candidate's screen
does not name the internship: the database does not let a candidate read it (it would need a migration).
