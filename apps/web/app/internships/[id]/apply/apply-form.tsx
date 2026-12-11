'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../../lib/keep-fields';
import { applyAction, type ApplyState } from './actions';

export function ApplyForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<ApplyState, FormData>(applyAction, {});
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <input type="hidden" name="id" value={id} />
      <label htmlFor="motivation">ليه المجال ده؟ (سطرين)</label>
      <textarea id="motivation" name="motivation" rows={3} maxLength={600} />
      <label htmlFor="answer">إجابة مهمة الدخول</label>
      <textarea id="answer" name="answer" rows={6} maxLength={4000} />
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        ابعت طلب التدريب
      </button>
    </form>
  );
}
