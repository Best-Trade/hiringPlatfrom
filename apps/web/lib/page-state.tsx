import Link from 'next/link';
import type { ReactNode } from 'react';
import { EMPLOYER_PROBLEMS } from './employer-problems';

type Params = Record<string, string | string[] | undefined>;

/** The "done" notice and the "problem" alert a company page shows after a form action sent the person back with ?done= or ?problem=. */
export function Flash({ sp, done }: { sp: Params; done: Record<string, string> }) {
  const d = typeof sp.done === 'string' ? done[sp.done] : undefined;
  const p = typeof sp.problem === 'string' ? (EMPLOYER_PROBLEMS[sp.problem] ?? EMPLOYER_PROBLEMS.failed) : undefined;
  return (
    <>
      {d ? (
        <p className="notice" role="status">
          {d}
        </p>
      ) : null}
      {p ? (
        <p className="error" role="alert">
          {p}
        </p>
      ) : null}
    </>
  );
}

/** The two states every company page has besides its data: the API could not be reached, and "this page is for the owner". */
export function Unavailable({ here, forbidden, what }: { here: string; forbidden: boolean; what: string }): ReactNode {
  return forbidden ? (
    <section className="state" role="alert">
      <p>{what} متاح لصاحب الشركة بس.</p>
    </section>
  ) : (
    <section className="state" role="alert">
      <p>مقدرناش نحمّل {what} دلوقتي. جرّب تاني.</p>
      <Link className="button" href={here}>
        حاول تاني
      </Link>
    </section>
  );
}

/** A screen whose service is specified but not built yet: the API answers 404 for it. */
export function NotReady({ what }: { what: string }): ReactNode {
  return (
    <section className="state" role="status">
      <p>{what} لسه مش متاحة. هتشتغل أول ما الخدمة تتفعّل.</p>
    </section>
  );
}
