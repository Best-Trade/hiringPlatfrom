'use client';

import { useActionState } from 'react';
import { login, type StaffLoginState } from './actions';

export function StaffLoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<StaffLoginState, FormData>(login, {});
  return (
    <form action={action} className="form" noValidate>
      <input type="hidden" name="next" value={next} />
      <label htmlFor="email">الإيميل</label>
      <input
        id="email"
        name="email"
        type="email"
        defaultValue={state.email}
        autoComplete="username"
        dir="ltr"
        required
        aria-invalid={state.error ? true : undefined}
      />
      <label htmlFor="password">الباسورد</label>
      <input
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        dir="ltr"
        required
        aria-invalid={state.error ? true : undefined}
        aria-describedby={state.error ? 'staff-error' : undefined}
      />
      {state.error ? (
        <p id="staff-error" className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'بندخّلك…' : 'دخول'}
      </button>
    </form>
  );
}
