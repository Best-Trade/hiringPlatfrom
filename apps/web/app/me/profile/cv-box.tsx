'use client';

import { useActionState } from 'react';
import { MAX_DOCUMENT_BYTES } from '../../../lib/documents';
import { deleteCvAction, uploadCvAction, type CvActionState } from './cv-actions';

export function CvBox({ has, uploadedAt }: { has: boolean; uploadedAt?: string }) {
  const [state, action, pending] = useActionState<CvActionState, FormData>(uploadCvAction, {});
  return (
    <section className="panel" aria-labelledby="cv">
      <h2 id="cv">السيرة الذاتية (CV)</h2>
      <p className="hint">
        {has ? `مرفوعة${uploadedAt ? ` من ${new Date(uploadedAt).toLocaleDateString('ar-EG')}` : ''}.` : 'لسه ما رفعتش.'} الشركة بتشوفها بعد
        ما تضمك للقايمة المختصرة، وكل مرة بتفتحها بتظهرلك في «مين شاف بياناتي».
      </p>
      <form action={action} className="form" aria-label="رفع السيرة الذاتية">
        <label htmlFor="cv-file">{has ? 'استبدلها' : 'ارفعها'} (PDF أو صورة، لحد 5 ميجا)</label>
        <input
          id="cv-file"
          className="link-box"
          type="file"
          name="file"
          accept="application/pdf,image/jpeg,image/png"
          required
          onChange={(e) => e.target.setCustomValidity((e.target.files?.[0]?.size ?? 0) > MAX_DOCUMENT_BYTES ? 'الملف أكبر من 5 ميجا.' : '')}
        />
        {state.done ? (
          <p className="notice" role="status">
            السيرة اترفعت.
          </p>
        ) : null}
        {state.error ? (
          <p className="error" role="alert">
            {state.error}
          </p>
        ) : null}
        <button className="button secondary" type="submit" disabled={pending}>
          {pending ? 'بنرفع…' : 'ارفع'}
        </button>
      </form>
      {has ? (
        <form action={deleteCvAction}>
          <button className="button secondary" type="submit">
            امسح السيرة
          </button>
        </form>
      ) : null}
    </section>
  );
}
