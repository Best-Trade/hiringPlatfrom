import Link from 'next/link';

export const metadata = { title: 'الصفحة مش موجودة — وظفني' };

export default function NotFound() {
  return (
    <main className="auth">
      <h1>الصفحة دي مش موجودة</h1>
      <p>ممكن اللينك يكون غلط، أو الصفحة اتشالت.</p>
      <p>
        <Link href="/jobs" className="button">
          شوف الوظايف
        </Link>
      </p>
      <p className="crumb">
        <Link href="/">الرئيسية</Link>
      </p>
    </main>
  );
}
