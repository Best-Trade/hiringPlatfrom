# Phase 3, batch 5: bulk stage moves with undo

Status: built on `phase-3/core-backend`. Database rules: migration 022 (`app.bulk_stage_operations`, `app.bulk_stage_items`,
`app.bulk_change_stage`, `app.undo_bulk_stage`), on top of `app.change_application_stage` (migration 020). API:
`apps/api/src/modules/applications/company.routes.ts`. Tests: `supabase/tests/bulk_stage_test.sql` (BS1 to BS16) and
`apps/api/test/bulk-stage.test.ts` (BM1 to BM8, with contract checks).

Written before the code. Sources: screen 11 (`Applicants`) of `docs/product/source/1-Core/for-developers/ACCEPTANCE-CRITERIA.md`
("a rejection, single or bulk, needs a reason from the fixed list, by a person", T5) and `bulkChangeStage` in the OpenAPI spec
("returns an undo_token valid for 30 seconds").

## Who may call what

| Operation | Route | Who |
| --- | --- | --- |
| bulkChangeStage | `POST /v1/company/applications/bulk-stage` | company_owner, recruiter |
| undoBulkChangeStage (new) | `POST /v1/company/applications/bulk-stage/{undo_token}/undo` | company_owner, recruiter |

## Criteria

- **BM1 Access.** Only the owner or a recruiter of the company moves or undoes. A department manager and a candidate get 403, no
  token 401. (BS1, BS10, BM1, BM6)
- **BM2 Size.** 1 to 100 distinct application ids; the move is under_review, shortlisted or rejected (the bulk action never hires,
  offers or schedules). Unknown fields are refused. (BS2, BS3c, BM2)
- **BM3 Reason.** A bulk rejection needs one reason from the fixed list, the same for the whole batch; a bad reason or note refuses
  the whole batch before anything moves (T5). (BS3, BM3)
- **BM4 Each application stands alone.** Every row goes through the single-move rules of migration 020. A row that cannot move is
  reported `refused` with its reason (`stage_change_not_allowed`, `application_not_found`) and the others still move. Another
  company's application is `application_not_found` and is never touched. (BS4 to BS6, BM4)
- **BM5 Same move twice** reports `unchanged` and writes nothing. (BM5)
- **BM6 Audit.** Every moved application writes history (with the reason and note) and an `application.stage` audit row; the batch
  writes one `application.bulk_stage` row. (BS8)
- **BM7 Undo window.** The answer gives `undo_token` and `undo_expires_at`, 30 seconds after the move. After that, undo answers 409
  `undo_expired`. (BS7, BS15, BM4, BM8)
- **BM8 Undo restores only what is untouched.** An application still in the batch's status goes back to where it was; one moved
  again since is left alone and reported `skipped`; refused rows are not part of the undo. (BS11, BS12, BS12b, BM7)
- **BM9 Once, same company.** A batch is undone once (409 `already_undone`); another company gets 404 and cannot even read the batch
  tables; nobody writes them directly. (BS9, BS9b, BS13, BS16, BM6, BM7)
- **BM10 Undo audit.** The undo writes history for each restored application (note `undo`) and one `application.bulk_stage_undo`
  audit row. (BS14)

## Notes

- Undo bypasses the move rules on purpose (for example rejected back to submitted). It is safe because it only touches
  applications still in the exact status the batch set, within 30 seconds.
- Moves never send anything to the candidate, so there is nothing to call back on undo.
