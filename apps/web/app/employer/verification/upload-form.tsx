'use client';

import { useActionState, useState } from 'react';
import { MAX_DOCUMENT_BYTES } from '../../../lib/documents';
import { uploadDocumentAction, type UploadState } from './actions';

export function UploadForm({ docType, label }: { docType: string; label: string }) {
  const [state, action, pending] = useActionState<UploadState, FormData>(uploadDocumentAction, {});
  const [tooBig, setTooBig] = useState(false);
  return (
    <form action={action} className="form" aria-label={`رفع ${label}`}>
      <input type="hidden" name="doc_type" value={docType} />
      <label htmlFor={`file-${docType}`}>{label} (PDF أو صورة، لحد 5 ميجا)</label>
      <input
        id={`file-${docType}`}
        className="link-box"
        type="file"
        name="file"
        accept="application/pdf,image/jpeg,image/png"
        required
        onChange={(e) => setTooBig((e.target.files?.[0]?.size ?? 0) > MAX_DOCUMENT_BYTES)}
      />
      {tooBig ? (
        <p className="error" role="alert">
          الملف أكبر من 5 ميجا.
        </p>
      ) : null}
      {state.done ? (
        <p className="notice" role="status">
          الملف اترفع.
        </p>
      ) : null}
      {state.error ? (
        <p className="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="button secondary" type="submit" disabled={pending || tooBig}>
        {pending ? 'بنرفع…' : `ارفع ${label}`}
      </button>
    </form>
  );
}
