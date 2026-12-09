'use client';

import { useActionState } from 'react';
import { unlockContactAction, type ContactState } from './actions';

export function ContactBox({ id, unlocked }: { id: string; unlocked: boolean }) {
  const [state, action, pending] = useActionState<ContactState, FormData>(unlockContactAction, {});
  return (
    <section aria-label="بيانات التواصل">
      <h2>بيانات التواصل</h2>
      {state.phone ? (
        <p role="status">
          الموبايل: <span dir="ltr">{state.phone}</span>
          {state.email ? (
            <>
              <br />
              الإيميل: <span dir="ltr">{state.email}</span>
            </>
          ) : null}
        </p>
      ) : (
        <form action={action}>
          <input type="hidden" name="id" value={id} />
          <p className="hint">فتح البيانات بيتسجل، والمرشح بيشوف إنكم فتحتوها.</p>
          {state.error ? (
            <p className="error" role="alert">
              {state.error}
            </p>
          ) : null}
          <button className="button" type="submit" disabled={pending}>
            {pending ? 'بنفتح…' : unlocked ? 'اعرض بيانات التواصل' : 'افتح بيانات التواصل'}
          </button>
        </form>
      )}
    </section>
  );
}
