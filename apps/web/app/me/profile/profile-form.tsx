'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../lib/keep-fields';
import { JOB_SEARCH } from '../../../lib/labels';
import type { Profile } from '../../../lib/profile';
import { saveProfileAction, type ProfileState } from './actions';

export function ProfileForm({ profile }: { profile: Profile }) {
  const [state, action, pending] = useActionState<ProfileState, FormData>(saveProfileAction, {});
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <label htmlFor="full_name">الاسم</label>
      <input id="full_name" name="full_name" type="text" maxLength={120} defaultValue={profile.full_name} autoComplete="name" />
      <label htmlFor="city">المحافظة</label>
      <input id="city" name="city" type="text" maxLength={80} defaultValue={profile.city ?? ''} />
      <label htmlFor="area">المنطقة</label>
      <input id="area" name="area" type="text" maxLength={80} defaultValue={profile.area ?? ''} />
      <label htmlFor="email">الإيميل</label>
      <input id="email" name="email" type="email" dir="ltr" defaultValue={profile.email ?? ''} autoComplete="email" />
      <label htmlFor="job_search_status">بتدوّر على شغل؟</label>
      <select id="job_search_status" name="job_search_status" defaultValue={profile.job_search_status ?? ''}>
        <option value="">اختار</option>
        {Object.entries(JOB_SEARCH).map(([code, label]) => (
          <option key={code} value={code}>
            {label}
          </option>
        ))}
      </select>
      {state.done ? (
        <p className="notice" role="status">
          البيانات اتحفظت.
        </p>
      ) : null}
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        احفظ
      </button>
    </form>
  );
}
