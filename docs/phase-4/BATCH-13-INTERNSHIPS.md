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

Not yet (part 2): applying, the company's decision, the intern accepting the terms (`INMy`), and the tracker with
deliverables, mentor reviews and stipends (`INTracker`).
