import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { STAFF_ACCESS_COOKIE, STAFF_REFRESH_COOKIE } from '../../lib/staff-session';
import { SideMenu, type MenuGroup } from '../side-menu';

const GROUPS: MenuGroup[] = [
  {
    title: 'التوظيف',
    links: [
      { href: '/employer', label: 'الوظايف', exact: true },
      { href: '/employer/dashboard', label: 'المؤشرات' },
      { href: '/employer/talent-pool', label: 'بنك المواهب' },
      { href: '/employer/employees', label: 'الموظفين الجداد' },
      { href: '/employer/internships', label: 'التدريب المدفوع' },
      { href: '/employer/hire-results', label: 'نتايج التعيين' },
      { href: '/employer/appeals', label: 'الاعتراضات' },
      { href: '/employer/hidden-jobs', label: 'وظايف مخفية' },
    ],
  },
  {
    title: 'الشركة',
    links: [
      { href: '/employer/team', label: 'الفريق' },
      { href: '/employer/verification', label: 'التوثيق' },
      { href: '/employer/subscription', label: 'الاشتراك' },
      { href: '/employer/audit-log', label: 'سجل المراجعة' },
    ],
  },
];

// The company menu, shown only to a signed-in staff member (the sign-in page has none).
export default async function EmployerLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const signedIn = Boolean(jar.get(STAFF_ACCESS_COOKIE)?.value || jar.get(STAFF_REFRESH_COOKIE)?.value);
  if (!signedIn) return <>{children}</>;
  return (
    <SideMenu label="قايمة الشركة" tone="company" groups={GROUPS}>
      {children}
    </SideMenu>
  );
}
