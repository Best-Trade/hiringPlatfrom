export const metadata = { title: 'اللينك مش شغال — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

// The same page for a token that is malformed, unknown or expired (rule K1): it never says which.
export default function LinkNotFound() {
  return (
    <main>
      <h1>اللينك ده انتهى أو مش صحيح</h1>
      <p>لو عندك رد على الغياب عن المقابلة، كلّم الشركة اللي بعتتلك الرسالة.</p>
    </main>
  );
}
