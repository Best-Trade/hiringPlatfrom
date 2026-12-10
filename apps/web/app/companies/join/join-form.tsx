'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../lib/keep-fields';
import { joinAction, type JoinState } from './actions';

export function JoinForm() {
  const [state, action, pending] = useActionState<JoinState, FormData>(joinAction, {});
  if (state.sent)
    return (
      <p className="notice" role="status">
        طلبكم وصل. هنتصل بيكم على الرقم اللي كتبته.
      </p>
    );
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <label htmlFor="company_name">اسم الشركة</label>
      <input id="company_name" name="company_name" type="text" maxLength={200} required />
      <label htmlFor="contact_name">اسمك</label>
      <input id="contact_name" name="contact_name" type="text" maxLength={120} required autoComplete="name" />
      <label htmlFor="phone">رقم الموبايل</label>
      <input id="phone" name="phone" type="tel" dir="ltr" required autoComplete="tel-national" />
      <label htmlFor="email">الإيميل (اختياري)</label>
      <input id="email" name="email" type="email" dir="ltr" autoComplete="email" />
      <label htmlFor="need">محتاجين إيه؟</label>
      <textarea id="need" name="need" rows={4} maxLength={2000} required />
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'بنبعت…' : 'ابعت الطلب'}
      </button>
    </form>
  );
}
