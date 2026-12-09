import type { InterviewRow } from './interview.repository.js';

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

/** The company's view of one interview (CompanyInterview). The link token never leaves the SMS. */
export function presentInterview(r: InterviewRow) {
  return {
    id: r.id,
    status: r.status,
    location: r.location,
    slots: r.slots.map((s) => ({ start: iso(s.start), end: iso(s.end) })),
    scheduled: r.scheduled ? { start: iso(r.scheduled.start), end: iso(r.scheduled.end) } : null,
    confirm_deadline: iso(r.confirm_deadline),
    link_expires_at: iso(r.link_expires_at),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

/** InterviewForCandidate: what the SMS link shows. Built by app.interview_for_link; only dates are normalised here. */
export function presentLinkView(v: Record<string, unknown>) {
  const range = (x: unknown) => {
    const r = x as { start: string; end: string } | null;
    return r ? { start: iso(r.start), end: iso(r.end) } : null;
  };
  return {
    job_title: v.job_title,
    company_name: v.company_name,
    location: v.location,
    status: v.status,
    slots: ((v.slots as unknown[] | null) ?? []).map(range),
    scheduled: range(v.scheduled),
    confirm_deadline: iso((v.confirm_deadline as string | null) ?? null),
    can_apologize: v.can_apologize === true,
  };
}

/** AbsenceForCandidate: what the absence reply link shows. */
export function presentAbsenceView(v: Record<string, unknown>) {
  return {
    job_title: v.job_title,
    company_name: v.company_name,
    interview_start: iso((v.interview_start as string | null) ?? null),
    response_due_at: iso((v.response_due_at as string | null) ?? null),
    answered: v.answered === true,
    open: v.open === true,
  };
}
