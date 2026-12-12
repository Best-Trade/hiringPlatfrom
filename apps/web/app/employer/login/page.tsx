import Link from 'next/link';
import { safeEmployerNext } from '../../../lib/safe-path';
import { StaffLoginForm } from './login-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'دخول الشركات — وظفني' };

export default async function EmployerLogin({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const next = safeEmployerNext(sp.next);
  return (
    <main className="auth">
      <h1>دخول الشركات</h1>
      {sp.setup === '1' ? (
        <p className="notice" role="status">
          الباسورد اتعمل. ادخل بيه دلوقتي.
        </p>
      ) : null}
      <p>ادخل بالإيميل والباسورد بتوعك عشان تتابع وظايفك والمتقدمين.</p>
      <StaffLoginForm next={next} />
      <p className="crumb">
        <Link href="/employer/forgot">نسيت الباسورد؟</Link>
      </p>
      <p className="crumb">
        لسه مالكش حساب؟ <Link href="/companies/join">سجّل شركتك</Link>
      </p>
    </main>
  );
}
