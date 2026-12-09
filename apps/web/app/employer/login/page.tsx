import { safeEmployerNext } from '../../../lib/safe-path';
import { StaffLoginForm } from './login-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'دخول الشركات — منصة التوظيف بالدليل' };

export default async function EmployerLogin({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = safeEmployerNext((await searchParams).next);
  return (
    <main>
      <h1>دخول الشركات</h1>
      <p>ادخل بالإيميل والباسورد بتوعك عشان تتابع وظايفك والمتقدمين.</p>
      <StaffLoginForm next={next} />
    </main>
  );
}
