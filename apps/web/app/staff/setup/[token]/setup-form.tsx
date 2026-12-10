'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../../lib/keep-fields';
import { setPassword, type SetupState } from './actions';

export function SetupForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(setPassword, {});
  const marked = (field: SetupState['field']) => ({
    'aria-invalid': state.field === field ? true : undefined,
    'aria-describedby': state.field === field ? 'setup-error' : undefined,
  });
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <input type="hidden" name="token" value={token} />
      <label htmlFor="password">الباسورد الجديد</label>
      <input id="password" name="password" type="password" autoComplete="new-password" dir="ltr" required {...marked('password')} />
      <p className="hint">10 حروف على الأقل.</p>
      <label htmlFor="confirm">اكتبه تاني</label>
      <input id="confirm" name="confirm" type="password" autoComplete="new-password" dir="ltr" required {...marked('confirm')} />
      {state.error ? (
        <p id="setup-error" className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'بنحفظ…' : 'احفظ الباسورد'}
      </button>
    </form>
  );
}
