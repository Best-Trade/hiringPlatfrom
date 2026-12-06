import Link from 'next/link';

export default function Home() {
  return (
    <main>
      <h1>منصة التوظيف بالدليل</h1>
      <p>دوّر على وظيفة تناسبك وقدّم من موبايلك في دقايق.</p>
      <Link className="button" href="/jobs">
        شوف الوظايف
      </Link>
    </main>
  );
}
