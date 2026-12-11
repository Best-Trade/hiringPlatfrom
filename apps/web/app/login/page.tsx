import { safeNext } from '../../lib/safe-path';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'دخول — وظفني' };

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = safeNext((await searchParams).next);
  return (
    <main className="auth">
      <h1>دخول</h1>
      <p>ادخل برقم موبايلك عشان تقدّم وتتابع طلباتك.</p>
      <LoginForm next={next} />
    </main>
  );
}
