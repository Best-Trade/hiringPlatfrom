import Link from 'next/link';

export const metadata = { title: 'نسيت الباسورد — وظفني' };

// There is no email service, so nothing is sent from here: a person who already has the right makes the one-time link.
export default function Forgot() {
  return (
    <main className="auth">
      <h1>نسيت الباسورد</h1>
      <p>بنرجّعلك حسابك بلينك جديد تعمل منه باسورد. اللينك بيشتغل مرة واحدة لمدة 72 ساعة.</p>
      <section className="panel" aria-labelledby="member">
        <h2 id="member">مسؤول توظيف أو مدير قسم</h2>
        <p>اطلب من صاحب الشركة يفتح صفحة «الفريق والصلاحيات» ويدوس «لينك باسورد جديد» جنب اسمك.</p>
      </section>
      <section className="panel" aria-labelledby="owner">
        <h2 id="owner">صاحب الشركة</h2>
        <p>تواصل مع إدارة وظفني، وهتبعتلك لينك جديد بعد ما تتأكد من هويتك.</p>
      </section>
      <p className="crumb">
        <Link href="/employer/login">← رجوع للدخول</Link>
      </p>
    </main>
  );
}
