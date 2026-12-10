'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../lib/keep-fields';
import { signInAdmin, type AdminLoginState } from './actions';

export function AdminLoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<AdminLoginState, FormData>(signInAdmin, {});
  const invalid = state.error ? true : undefined;
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <input type="hidden" name="next" value={next} />
      <label htmlFor="email">الإيميل</label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete="username"
        dir="ltr"
        required
        defaultValue={state.email}
        aria-invalid={invalid}
      />
      <label htmlFor="password">الباسورد</label>
      <input id="password" name="password" type="password" autoComplete="current-password" dir="ltr" required aria-invalid={invalid} />
      <label htmlFor="totp">كود تطبيق التحقق</label>
      <input
        id="totp"
        name="totp"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        dir="ltr"
        maxLength={6}
        required
        aria-invalid={invalid}
        aria-describedby={state.error ? 'admin-error' : undefined}
      />
      {state.error ? (
        <p id="admin-error" className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'بندخّلك…' : 'دخول'}
      </button>
    </form>
  );
}
