import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../lib/api';
import { getPublicInternships, getPublicPrograms, type Program, type PublicInternship } from '../../lib/internships';
import { dateLabel, numberLabel, workplaceLabel } from '../../lib/labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'التدريب المدفوع — وظفني' };

export default async function PublicInternships() {
  let programs: Program[] = [];
  let places: PublicInternship[] = [];
  let failed = false;
  try {
    const [p, i] = await Promise.all([getPublicPrograms(), getPublicInternships()]);
    // 404 before launch: the page does not exist yet.
    if (!p.ok || !i.ok) notFound();
    programs = p.data;
    places = i.data;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    failed = true;
  }

  if (failed) {
    return (
      <main>
        <h1>التدريب المدفوع</h1>
        <section className="state" role="alert">
          <p>مقدرناش نحمّل التدريبات دلوقتي. جرّب تاني.</p>
          <Link className="button" href="/internships">
            حاول تاني
          </Link>
        </section>
      </main>
    );
  }

  const program = programs.find((p) => places.some((i) => i.program_slug === p.slug)) ?? programs[0];
  return (
    <main className="home">
      <section className="hero">
        <p className="kicker amber">تدريب مدفوع</p>
        <h1>{program?.title ?? 'التدريب المدفوع'}</h1>
        <p>تدريب بمكافأة شهرية في شركة حقيقية، مع مدرب شغال في المجال. مش محتاج خبرة سابقة.</p>
        {program ? (
          <p>
            {numberLabel(program.weeks)} أسابيع · تبدأ {dateLabel(program.starts_on)}
            {program.shared_session ? ` · ${program.shared_session}` : ''}
          </p>
        ) : null}
      </section>

      <h2>الشركات المشاركة</h2>
      {places.length === 0 ? (
        <section className="state">
          <p>لسه مفيش أماكن منشورة. ارجع تاني قريب.</p>
        </section>
      ) : (
        <ul className="latest" aria-label="أماكن التدريب">
          {places.map((i) => (
            <li key={i.id} className="job">
              <div className="row-head">
                <h3>{i.company_name}</h3>
                <span className="pill off">{numberLabel(i.seats_left)} أماكن</span>
              </div>
              <p>{i.title}</p>
              <p className="facts chips">
                <span>{numberLabel(i.stipend_monthly)} جنيه/شهر</span>
                <span>{numberLabel(i.hours_per_week)} ساعة/أسبوع</span>
                <span>{workplaceLabel(i.workplace)}</span>
              </p>
              <p className="hint">الإجمالي طول التدريب: {numberLabel(i.stipend_total)} جنيه</p>
              <Link className="button" href={`/internships/${i.id}/apply`}>
                قدّم
              </Link>
            </li>
          ))}
        </ul>
      )}
      <section className="panel">
        <h2>إزاي بنحمي مكافأتك</h2>
        <ul>
          <li>المكافأة ومواعيدها مكتوبين، وبتوافق عليهم قبل ما تبدأ.</li>
          <li>الشركة بتدفعلك مباشرة، ولو ما وصلتش بنراجع البلاغ.</li>
          <li>التدريب بيقوّي فرصتك، بس مش وعد بشغل.</li>
        </ul>
        <p className="crumb">
          <Link href="/me/internships">تدريبي</Link>
        </p>
      </section>
    </main>
  );
}
