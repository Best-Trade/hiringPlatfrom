import Link from 'next/link';

// The empty state of the jobs list (rule G1: every screen has loading, empty, error and success states). The list itself comes later.
export default function Jobs() {
  return (
    <main>
      <h1>الوظايف</h1>
      <section className="state" aria-live="polite">
        <p>مفيش وظايف متاحة دلوقتي. ارجع تاني قريب.</p>
        <Link className="button secondary" href="/">
          الرئيسية
        </Link>
      </section>
    </main>
  );
}
