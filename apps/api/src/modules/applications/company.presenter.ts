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

/** ApplicantRow. No score until matching is built: scores is null and scores_status is pending (owner decision, 9 Dec 2026). */
export function presentApplicant(r: ApplicantRowColumns) {
  return {
    application_id: r.application_id,
    candidate_display_name: displayName(r.full_name, r.status),
    city: r.city,
    method: r.method,
    status: r.status,
    scores: null,
    scores_status: 'pending' as const,
    answered: `${r.required_answered}/${r.required_total}`,
    has_voice_interview: r.has_voice_interview,
    applied_at: r.submitted_at,
  };
}

/**
 * RequirementCheck rows without matching: every requirement is "unverified"; an uncertain one carries the candidate's own
 * yes/no as its evidence (C6), so the company sees it as a claim, not a verified fact.
 */
export function presentChecks(rows: CheckColumns[]) {
  return rows.map((r) => ({
    requirement: r.text,
    kind: r.kind,
    result: 'unverified',
    evidence_text: r.is_uncertain && r.confirmed !== null ? (r.confirmed ? 'المرشح أكّد: أيوه' : 'المرشح قال: لأ') : null,
    evidence_source: r.is_uncertain && r.confirmed !== null ? 'manual' : null,
    confidence: null,
  }));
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
