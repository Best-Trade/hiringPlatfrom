import { JoinForm } from './join-form';

export const metadata = { title: 'سجّل شركتك — منصة التوظيف بالدليل' };

export default function Join() {
  return (
    <main>
      <h1>سجّل شركتك</h1>
      <p>سيب بياناتك وهنكلمك نعمل حساب للشركة.</p>
      <JoinForm />
    </main>
  );
}
