'use client';

import Link from 'next/link';

/** An unexpected failure in any page. Nothing about the error itself is shown to the reader. */
export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="auth">
      <h1>حصلت مشكلة عندنا</h1>
      <p role="alert">مقدرناش نعرض الصفحة. جرّب تاني بعد شوية.</p>
      <button className="button" type="button" onClick={() => retry()}>
        جرّب تاني
      </button>
      <p className="crumb">
        <Link href="/">الرئيسية</Link>
      </p>
    </main>
  );
}
