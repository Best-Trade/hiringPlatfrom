# Phase 3, batch 8: rule-based matching

Status: built on `phase-3/core-backend`. Owner decision (9 Dec 2026): clear rules now, no AI; an AI model can replace the rules
later behind the same tables and API. Database: migration 024 (`app.compute_match`, `app.refresh_matches`, `refresh_matches` in
`app.run_job`). API: `modules/applications` (company list, shortlist, detail) and the cron task in `src/jobs/schedule.ts`.
Tests: `supabase/tests/matching_test.sql` (M1-M14) and `apps/api/test/matching.test.ts` (MT1-MT10).

## How it works

- Every 15 minutes the cron task `refresh_matches` scores up to 500 open applications: those with no current result, and those
  whose candidate's profile facts changed after the last result. The old result is kept (not current); only the newest is shown.
- Each job requirement gets one check:

| Evidence found | Result | Confidence |
| --- | --- | --- |
| The candidate's own "no" to an uncertain requirement | not_met | high |
| The candidate's own "yes" to an uncertain requirement | met | low (a claim, not proof) |
| A profile fact of the requirement's type, verified or human-verified | met | from five factors |
| A profile fact of that type, not verified | partial | from five factors |
| Nothing | unverified (never not_met) | none |

- The five factors are relevance, specificity (an excerpt counts), verifiability (verified > confirmed > other), recency
  (under 1 year, under 3 years, older) and consistency. Their mean gives high (0.70 and up), medium (0.40 and up) or low.
- Three separate scores, never one number: **match** (weighted, over evidenced requirements only), **coverage** (the evidenced
  share of the total weight) and **evidence confidence**. Below the coverage threshold (setting `coverage_threshold_pct`, 60 by
  default) the state is `insufficient_evidence`, never a rejection. The rules version is stored as `rules-v1`.
- Only the cron role writes scores. Companies (and the API role) can read them but cannot insert or change them. Matching never
  moves an application to another stage.

## Criteria

- **MT1** Before matching runs, scores are `pending` and the ranked view is empty. (API MT1)
- **MT2** The cron task scores open applications only, and a second run with nothing changed does nothing. (SQL M3, M3b; API MT2)
- **MT3** Three separate scores per applicant; `ranked` above the threshold, `insufficient_evidence` below it. (SQL M4-M6, M11; API MT3)
- **MT4** Views split by state: ranked, insufficient_evidence, needs_review (not scored yet). (API MT4)
- **MT5** Sorts: newest, match (all musts met first, then match, then coverage), coverage; one cursor pages each sort. (API MT5)
- **MT6** Each requirement shows its result, evidence text, source, confidence and factors; unverified has no factors. (SQL M7-M10; API MT6)
- **MT7** The shortlist orders the people the company shortlisted by musts met, then match, then coverage. (API MT7)
- **MT8** New or changed evidence is picked up on the next run. (SQL M13; API MT8)
- **MT9** Matching never changes a stage. (SQL M12; API MT9)
- **MT10** Only the cron role computes; nobody else writes scores; another company sees nothing. (SQL M1, M2, M14, isolation T8b; API MT10)

## Not in this batch

- Reading CVs into profile facts (CV parsing) and the AI model. Until CV parsing exists, evidence comes from the candidate's
  answers and from facts added by people (Phase 5 work).
- Highlights, plus and minus lines on the shortlist stay empty (they need the AI model).
