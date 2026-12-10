'use client';

import { useActionState } from 'react';
import { keepFields } from '../../../lib/keep-fields';
import { dateTimeLabel } from '../../../lib/labels';
import { createCompanyAction, type CreateCompanyState } from './actions';

export interface Prefill {
  lead_id?: string;
  name?: string;
  owner_name?: string;
  owner_email?: string;
}

export function CompanyForm({ prefill }: { prefill: Prefill }) {
  const [state, action, pending] = useActionState<CreateCompanyState, FormData>(createCompanyAction, {});

  if (state.created) {
    const { name, email, link, expires } = state.created;
    return (
      <section className="notice" aria-label="الشركة اتعملت">
        <p role="status">اتعملت «{name}».</p>
        <label htmlFor="setup-link">لينك عمل الباسورد — ابعته لـ {email} بس</label>
        <input id="setup-link" className="link-box" type="text" readOnly dir="ltr" value={link} onFocus={(e) => e.target.select()} />
        <p>انسخه دلوقتي: مش هيظهر تاني. بيشتغل مرة واحدة لحد {dateTimeLabel(expires)}.</p>
        {/* A full load, so the form starts empty and the link is gone. */}
        <a className="button secondary" href="/admin/companies">
          شركة تانية
        </a>
      </section>
    );
  }

  const field = (name: 'name' | 'owner_name' | 'owner_email') => ({
    id: name,
    name,
    defaultValue: prefill[name],
    required: true,
    'aria-invalid': state.field === name ? true : undefined,
    'aria-describedby': state.field === name ? 'company-error' : undefined,
  });

  return (
    <form action={action} onSubmit={keepFields(action)} className="form" noValidate>
      {prefill.lead_id ? <input type="hidden" name="lead_id" value={prefill.lead_id} /> : null}
      <label htmlFor="name">اسم الشركة</label>
      <input {...field('name')} type="text" maxLength={200} />
      <label htmlFor="industry">مجال الشغل (اختياري)</label>
      <input id="industry" name="industry" type="text" maxLength={120} />
      <label htmlFor="owner_name">اسم صاحب الحساب</label>
      <input {...field('owner_name')} type="text" maxLength={120} />
      <label htmlFor="owner_email">إيميله</label>
      <input {...field('owner_email')} type="email" dir="ltr" autoComplete="off" />
      {state.error ? (
        <p id="company-error" className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'بنعمل الشركة…' : 'اعمل الشركة'}
      </button>
    </form>
  );
}
