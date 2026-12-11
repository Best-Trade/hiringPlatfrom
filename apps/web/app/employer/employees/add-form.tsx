'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../lib/keep-fields';
import { addEmployeeAction, type AddState } from './actions';

export function AddEmployeeForm() {
  const [state, action, pending] = useActionState<AddState, FormData>(addEmployeeAction, {});
  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      <label htmlFor="full_name">اسم الموظف</label>
      <input id="full_name" name="full_name" type="text" maxLength={120} />
      <label htmlFor="job_title">المسمى</label>
      <input id="job_title" name="job_title" type="text" maxLength={120} />
      <label htmlFor="start_date">تاريخ البداية</label>
      <input id="start_date" name="start_date" type="date" dir="ltr" />
      <label htmlFor="probation_months">فترة التجربة</label>
      <select id="probation_months" name="probation_months" defaultValue="3">
        <option value="3">3 شهور</option>
        <option value="2">شهرين</option>
        <option value="1">شهر</option>
        <option value="0">من غير تجربة</option>
      </select>
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        أضف الموظف
      </button>
    </form>
  );
}
