'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../lib/keep-fields';
import { inviteTeamAction, type InviteState } from './actions';

export function InviteForm({ jobs }: { jobs: { id: string; title: string }[] }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteTeamAction, {});
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <label htmlFor="team-email">الإيميل</label>
      <input id="team-email" name="email" type="email" dir="ltr" autoComplete="off" />
      <label htmlFor="team-role">الدور</label>
      <select id="team-role" name="role" defaultValue="">
        <option value="" disabled>
          اختار الدور
        </option>
        <option value="recruiter">مسؤول توظيف</option>
        <option value="dept_manager">مدير قسم</option>
      </select>
      {jobs.length > 0 ? (
        <fieldset>
          <legend>الوظايف اللي يشوفها مدير القسم</legend>
          {jobs.map((j) => (
            <label key={j.id} className="check">
              <input type="checkbox" name="job_ids" value={j.id} /> {j.title}
            </label>
          ))}
        </fieldset>
      ) : null}
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.invited ? (
        <div className="notice">
          <p role="status">عملنا الدعوة.</p>
          <label htmlFor="invite-link">لينك عمل الباسورد — ابعته لـ {state.invited.email} بس</label>
          <input id="invite-link" className="link-box" type="text" readOnly dir="ltr" value={state.invited.link} />
          <p>انسخه دلوقتي: مش هيظهر تاني. بيشتغل مرة واحدة لمدة 72 ساعة.</p>
        </div>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'بنعمل الدعوة…' : 'ادعو العضو'}
      </button>
    </form>
  );
}
