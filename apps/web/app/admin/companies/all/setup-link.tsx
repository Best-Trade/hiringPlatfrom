'use client';

import { useActionState } from 'react';
import { setupLinkAction, type LinkState } from './actions';

export function SetupLinkForm({ staffId, email }: { staffId: string; email: string }) {
  const [state, action, pending] = useActionState<LinkState, FormData>(setupLinkAction, {});
  return (
    <form action={action} className="form">
      <input type="hidden" name="staff_id" value={staffId} />
      {state.link ? (
        <>
          <label htmlFor={`l-${staffId}`}>اللينك الجديد — ابعته لـ {email} بس</label>
          <input
            id={`l-${staffId}`}
            className="link-box"
            type="text"
            readOnly
            dir="ltr"
            value={state.link}
            onFocus={(e) => e.target.select()}
          />
          <p className="hint">انسخه دلوقتي: مش هيظهر تاني.</p>
        </>
      ) : (
        <button className="button secondary" type="submit" disabled={pending}>
          لينك باسورد جديد لصاحب الحساب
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
