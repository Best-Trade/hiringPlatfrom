'use client';

import { useActionState } from 'react';
import { memberLinkAction, type MemberLinkState } from './actions';

export function MemberLink({ id, email }: { id: string; email: string }) {
  const [state, action, pending] = useActionState<MemberLinkState, FormData>(memberLinkAction, {});
  return (
    <form action={action} className="form">
      <input type="hidden" name="id" value={id} />
      {state.link ? (
        <>
          <label htmlFor={`m-${id}`}>اللينك الجديد — ابعته لـ {email} بس</label>
          <input id={`m-${id}`} className="link-box" type="text" readOnly dir="ltr" value={state.link} onFocus={(e) => e.target.select()} />
          <p className="hint">انسخه دلوقتي: مش هيظهر تاني. بيشتغل مرة واحدة لمدة 72 ساعة.</p>
        </>
      ) : (
        <button className="button secondary" type="submit" disabled={pending}>
          لينك باسورد جديد
        </button>
      )}
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
