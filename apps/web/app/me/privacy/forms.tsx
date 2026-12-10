'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../lib/keep-fields';
import { CANDIDATE_APPEAL_KINDS } from '../../../lib/labels';
import { appealAction, deletionAction, type PrivacyState } from './actions';

function Answer({ state }: { state: PrivacyState }) {
  if (state.done)
    return (
      <p className="notice" role="status">
        {state.done}
      </p>
    );
  return state.error ? (
    <p className="error" role="alert">
      {state.error}
    </p>
  ) : null;
}

export function AppealForm({ applications }: { applications: { id: string; title: string }[] }) {
  const [state, action, pending] = useActionState<PrivacyState, FormData>(appealAction, {});
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <label htmlFor="application_id">أنهي طلب؟</label>
      <select id="application_id" name="application_id" defaultValue="">
        <option value="">اختار الطلب</option>
        {applications.map((a) => (
          <option key={a.id} value={a.id}>
            {a.title}
          </option>
        ))}
      </select>
      <label htmlFor="kind">نوع الاعتراض</label>
      <select id="kind" name="kind" defaultValue="human_review">
        {Object.entries(CANDIDATE_APPEAL_KINDS).map(([code, label]) => (
          <option key={code} value={code}>
            {label}
          </option>
        ))}
      </select>
      <label htmlFor="body">اشرح</label>
      <textarea id="body" name="body" rows={4} maxLength={2000} />
      <Answer state={state} />
      <button className="button" type="submit" disabled={pending}>
        ابعت الاعتراض
      </button>
    </form>
  );
}

export function DeletionForm() {
  const [state, action, pending] = useActionState<PrivacyState, FormData>(deletionAction, {});
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <label className="choice">
        <input type="checkbox" name="confirm" /> فاهم إن بياناتي هتتمسح وطلباتي المفتوحة هتتسحب
      </label>
      <Answer state={state} />
      <button className="button secondary" type="submit" disabled={pending}>
        اطلب مسح بياناتي
      </button>
    </form>
  );
}
