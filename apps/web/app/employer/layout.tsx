import Link from 'next/link';
import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { STAFF_ACCESS_COOKIE, STAFF_REFRESH_COOKIE } from '../../lib/staff-session';

// The company menu, shown only to a signed-in staff member (the sign-in page has none).
export default async function EmployerLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const signedIn = Boolean(jar.get(STAFF_ACCESS_COOKIE)?.value || jar.get(STAFF_REFRESH_COOKIE)?.value);
  return (
    <>
      {signedIn ? (
        <nav className="subnav" aria-label="قايمة الشركة">
          <Link href="/employer">الوظايف</Link>
          <Link href="/employer/dashboard">المؤشرات</Link>
          <Link href="/employer/hire-results">نتايج التعيين</Link>
          <details className="more">
            <summary>المزيد</summary>
            <div>
              <Link href="/employer/team">الفريق</Link>
              <Link href="/employer/hidden-jobs">وظايف مخفية</Link>
              <Link href="/employer/appeals">الاعتراضات</Link>
              <Link href="/employer/subscription">الاشتراك</Link>
              <Link href="/employer/verification">التوثيق</Link>
              <Link href="/employer/audit-log">سجل المراجعة</Link>
            </div>
          </details>
        </nav>
      ) : null}
      {children}
    </>
  );
}
