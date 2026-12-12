import Link from 'next/link';

export const metadata = { title: 'الشروط — وظفني' };

// DRAFT: written from what the system does today. A lawyer has to approve the wording before launch.
export default function Page() {
  return (
    <main>
      <h1>شروط الاستخدام</h1>
      <p className="notice">دي مسودة لسه تحت المراجعة القانونية.</p>
      <h2>للمرشح</h2>
      <ul>
        <li>التقديم من غير أي فلوس.</li>
        <li>البيانات اللي بتكتبها تكون صحيحة وتخصّك.</li>
        <li>فيه حد لعدد الطلبات في الأسبوع.</li>
      </ul>
      <h2>للشركة</h2>
      <ul>
        <li>الوظيفة بتتراجع قبل النشر، ولازم تكون حقيقية وبمرتب وشروط واضحة.</li>
        <li>ممنوع تطلب من أي مرشح فلوس.</li>
        <li>بيانات المرشحين تستخدمها للتوظيف على وظيفتك بس.</li>
        <li>النشر محتاج توثيق الشركة واشتراك ساري.</li>
      </ul>
      <h2>البلاغات</h2>
      <ul>
        <li>أي وظيفة ممكن يتبلّغ عنها، وممكن تتخفي لحد ما تتراجع.</li>
        <li>المنصة تقدر توقف أي حساب بيخالف الشروط.</li>
      </ul>
      <p className="crumb">
        <Link href="/">الرئيسية</Link>
      </p>
    </main>
  );
}
