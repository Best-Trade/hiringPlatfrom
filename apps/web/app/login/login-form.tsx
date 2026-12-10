'use client';

import { useActionState } from 'react';
import { maskPhone } from '../../lib/phone';
import { login, type LoginState } from './actions';

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, { step: 'phone' });
  return (
    <form action={action} className="form" noValidate>
      <input type="hidden" name="next" value={next} />
      {state.step === 'phone' ? (
        <>
          <label htmlFor="phone">رقم الموبايل</label>
          <input
            id="phone"
            name="phone"
            type="tel"
            defaultValue={state.typed}
            inputMode="numeric"
            autoComplete="tel-national"
            dir="ltr"
            placeholder="01012345678"
            required
            aria-invalid={state.error ? true : undefined}
            aria-describedby={state.error ? 'login-error' : undefined}
          />
          <p className="hint">هنبعتلك كود على الرقم ده. مفيش باسورد تفتكره.</p>
          {state.error ? (
            <p id="login-error" className="error" role="alert">
              {state.error}
            </p>
          ) : null}
          <button className="button" type="submit" name="intent" value="send" disabled={pending}>
            {pending ? 'بنبعت الكود…' : 'ابعتلي الكود'}
          </button>
        </>
      ) : (
        <>
          <input type="hidden" name="phone" value={state.phone} />
          <label htmlFor="code">كود التحقق</label>
          <input
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            dir="ltr"
            maxLength={6}
            placeholder="123456"
            required
            aria-invalid={state.error ? true : undefined}
            aria-describedby="code-hint"
          />
          <p id="code-hint" className="hint">
            بعتنا كود من 6 أرقام على <span dir="ltr">{maskPhone(state.phone ?? '')}</span>.
          </p>
          {state.error ? (
            <p className="error" role="alert">
              {state.error}
            </p>
          ) : null}
          <button className="button" type="submit" name="intent" value="verify" disabled={pending}>
            {pending ? 'بنتأكد…' : 'دخول'}
          </button>
          <button className="button secondary" type="submit" name="intent" value="back" formNoValidate disabled={pending}>
            غيّر الرقم
          </button>
        </>
      )}
    </form>
  );
}
