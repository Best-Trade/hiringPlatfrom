const STEPS = ['اتبعت', 'اتشاف', 'مقابلة', 'عرض'];
const REACHED: Record<string, number> = {
  submitted: 1,
  voice_requested: 2,
  under_review: 2,
  shortlisted: 2,
  interview_scheduled: 3,
  offer: 4,
  hired: 4,
};

/** How far an open application has got. A closed one shows only its status; the words above say it all, so this is not read out. */
export function Progress({ status }: { status: string }) {
  const reached = REACHED[status];
  if (!reached) return null;
  return (
    <ol className="progress" aria-hidden="true">
      {STEPS.map((s, i) => (
        <li key={s} className={i < reached ? 'done' : undefined}>
          {s}
        </li>
      ))}
    </ol>
  );
}
