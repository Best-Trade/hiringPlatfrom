import type {
  ApplicantRowColumns,
  CheckColumns,
  DetailColumns,
  AnswerColumns,
  HistoryColumns,
  FactColumns,
} from './company-application.repository.js';

const CONTACT_OPEN = ['shortlisted', 'interview_scheduled', 'offer', 'hired'];

/** First name and the first letter of the next name until the shortlist; the full name from the shortlist on (spec ApplicantRow). */
export function displayName(fullName: string, status: string): string {
  if (CONTACT_OPEN.includes(status)) return fullName;
  const [first, second] = fullName.trim().split(/\s+/);
  return second ? `${first} ${[...second][0]}.` : (first ?? '');
}

const num = (v: string | number | null): number | null => (v === null ? null : Number(v));

/** The three scores, separately (never one number), from the current match result; null while matching has not run. */
export function presentScores(r: ApplicantRowColumns) {
  if (r.match_state === null) return null;
  return {
    match_score: num(r.match_score),
    data_coverage: num(r.data_coverage)!,
    evidence_confidence: r.evidence_confidence!,
    state: r.match_state,
    must_met: r.must_met!,
    must_total: r.must_total!,
    model_version: r.model_version!,
  };
}

/** ApplicantRow. Scores come from rule-based matching (migration 024); "pending" until it has run for the application. */
export function presentApplicant(r: ApplicantRowColumns) {
  return {
    application_id: r.application_id,
    candidate_display_name: displayName(r.full_name, r.status),
    city: r.city,
    method: r.method,
    status: r.status,
    scores: presentScores(r),
    scores_status: r.match_state === null ? ('pending' as const) : ('ready' as const),
    answered: `${r.required_answered}/${r.required_total}`,
    has_voice_interview: r.has_voice_interview,
    applied_at: r.submitted_at,
  };
}

/**
 * RequirementCheck rows. With a match result, each check carries its result, evidence, source, confidence and the five factors.
 * Before matching has run, every requirement is "unverified"; an uncertain one shows the candidate's own yes/no (C6) as a claim.
 */
export function presentChecks(rows: CheckColumns[]) {
  return rows.map((r) => {
    if (r.result !== null) {
      return {
        requirement: r.text,
        kind: r.kind,
        result: r.result,
        evidence_text: r.evidence_text,
        evidence_source: r.evidence_source,
        confidence: r.confidence,
        confidence_factors:
          r.result === 'unverified'
            ? null
            : {
                relevance: num(r.f_relevance),
                specificity: num(r.f_specificity),
                verifiability: num(r.f_verifiability),
                recency: num(r.f_recency),
                consistency: num(r.f_consistency),
              },
      };
    }
    return {
      requirement: r.text,
      kind: r.kind,
      result: 'unverified',
      evidence_text: r.is_uncertain && r.confirmed !== null ? (r.confirmed ? 'المرشح أكّد: أيوه' : 'المرشح قال: لأ') : null,
      evidence_source: r.is_uncertain && r.confirmed !== null ? 'manual' : null,
      confidence: null,
      confidence_factors: null,
    };
  });
}

export function presentShortlistEntry(r: ApplicantRowColumns, checks: CheckColumns[]) {
  return { ...presentApplicant(r), checks: presentChecks(checks), highlights: [], plus: null, minus: null };
}

export function presentDetail(
  r: DetailColumns,
  x: { checks: CheckColumns[]; answers: AnswerColumns[]; history: HistoryColumns[]; facts: FactColumns[] },
) {
  return {
    ...presentShortlistEntry(r, x.checks),
    facts: x.facts,
    answers: x.answers,
    history: x.history,
    contact_unlocked: r.contact_unlocked_at !== null,
    first_viewed_at: r.first_viewed_at,
  };
}
