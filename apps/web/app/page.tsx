import Link from 'next/link';

export default function Home() {
  return (
    <main className="home">
      <section className="hero">
        <h1>شغلك الجاي يبدأ من هنا</h1>
        <p>دوّر على وظيفة تناسبك وقدّم من موبايلك في دقايق.</p>
        <form action="/jobs" method="get" className="search" role="search">
          <label htmlFor="home-q">الوظيفة أو المجال</label>
          <div className="search-row">
            <input id="home-q" name="q" type="search" maxLength={100} placeholder="مثلًا: مبيعات" autoComplete="off" />
            <button type="submit" className="button">
              بحث
            </button>
          </div>
        </form>
        <Link className="button secondary" href="/jobs">
          شوف الوظايف
        </Link>
      </section>

      <ul className="features">
        <li>
          <h2>وظايف متراجعة</h2>
          <p>كل إعلان بيتراجع قبل ما ينزل.</p>
        </li>
        <li>
          <h2>من غير باسورد</h2>
          <p>بتدخل بكود على موبايلك وتتابع طلباتك.</p>
        </li>
        <li>
          <h2>بياناتك ليك</h2>
          <p>بتعرف مين شافها، وتقدر تنزّلها أو تطلب مسحها.</p>
        </li>
      </ul>

      <section className="cta">
        <h2>عندك شركة؟</h2>
        <p>سيب بياناتك ونعمل لك حساب تنشر منه وظايفك.</p>
        <Link className="button" href="/companies/join">
          سجّل شركتك
        </Link>
      </section>
    </main>
  );
}
