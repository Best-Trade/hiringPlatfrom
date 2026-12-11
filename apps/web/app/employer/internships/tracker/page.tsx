import Link from 'next/link';
import { unwrapForCompanyPage } from '../../../../lib/company';
import {
  companyPlacements,
  END_OUTCOMES,
  listInternships,
  PLACEMENT_STATUS,
  STIPEND_STATUS,
  type Placement,
} from '../../../../lib/internships';
import { dateLabel, numberLabel } from '../../../../lib/labels';
import { RATINGS } from '../../../../lib/post-hire';
import { requireStaffToken } from '../../../../lib/staff-session';
import { EmployeeFlash } from '../../employees/flash';
import { endAction, mentorAction, paidAction, workReviewAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'متابعة المتدربين — وظفني' };

const HERE = '/employer/internships/tracker';
const TABS = [
  { key: 'work', label: 'الخطة والتسليمات' },
  { key: 'mentor', label: 'تقييمات المدرب' },
  { key: 'pay', label: 'المكافآت' },
  { key: 'end', label: 'النهاية' },
] as const;

const WEEK = 7 * 24 * 3600 * 1000;

/** Which week of the internship today is, kept between 0 (not started) and the last one. */
function weeks(p: Placement, today: number) {
  const start = Date.parse(p.starts_on);
  const total = Math.max(1, Math.round((Date.parse(p.ends_on) - start) / WEEK));
  const now = today < start ? 0 : Math.min(total, Math.floor((today - start) / WEEK) + 1);
  return { now, total };
}

/** One line under the intern's name: the thing that needs the company, or how they are doing. */
function headline(p: Placement): string {
  if (p.status !== 'active') return PLACEMENT_STATUS[p.status];
  if (p.deliverables.some((d) => d.accepted === null)) return 'تسليم محتاج مراجعة';
  if (p.stipends.some((s) => s.status === 'disputed')) return 'بلاغ على مكافأة';
  const last = [...p.mentor_reviews].reverse().find((r) => r.rating);
  return last?.rating ? (RATINGS[last.rating] ?? last.rating) : 'شغال';
}

export default async function Tracker({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = await requireStaffToken(HERE);
  const list = unwrapForCompanyPage(await companyPlacements(token), HERE);
  const internships = await listInternships(token).catch(() => null);
  const index = Math.max(
    0,
    list.findIndex((x) => x.id === sp.intern),
  );
  const p = list[index];
  const tab = TABS.find((t) => t.key === sp.tab)?.key ?? 'work';
  const plan = (internships?.ok ? internships.data.find((i) => i.id === p?.internship_id)?.learning_plan : undefined) ?? [];
  const link = (intern: string, key: string) => `${HERE}?intern=${encodeURIComponent(intern)}&tab=${key}`;
  const progress = p ? weeks(p, Date.now()) : null;
  const back = p ? <input type="hidden" name="back" value={`intern=${encodeURIComponent(p.id)}&tab=${tab}`} /> : null;

  return (
    <main className="wide">
      <p className="crumb">
        <Link href="/employer/internships">← التدريب المدفوع</Link>
      </p>
      <div className="page-head">
        <h1>متابعة المتدربين</h1>
        <Link className="button secondary" href="/employer/internships/new">
          + تدريب جديد
        </Link>
      </div>
      <EmployeeFlash sp={sp} done="اتسجّل." />
      {!p || !progress ? (
        <section className="state">
          <p>لسه مفيش متدربين. لما تقبل متقدم هيظهر هنا.</p>
        </section>
      ) : (
        <>
          <nav className="intern-picker" aria-label="المتدربين">
            {list.map((x, n) => (
              <Link key={x.id} href={link(x.id, tab)} aria-current={x.id === p.id ? 'page' : undefined}>
                <strong>متدرب {numberLabel(n + 1)}</strong>
                <span>{headline(x)}</span>
              </Link>
            ))}
          </nav>

          <section className="panel intern-head">
            <span className="avatar round" aria-hidden="true">
              {numberLabel(index + 1)}
            </span>
            <div>
              <h2>
                متدرب {numberLabel(index + 1)} · {p.title}
              </h2>
              <p className="hint">
                من {dateLabel(p.starts_on)} لـ {dateLabel(p.ends_on)} · {PLACEMENT_STATUS[p.status]}
              </p>
            </div>
            <div className="weeks">
              <p>
                {progress.now
                  ? `أسبوع ${numberLabel(progress.now)} من ${numberLabel(progress.total)}`
                  : `لسه ما بدأش · ${numberLabel(progress.total)} أسابيع`}
              </p>
              <progress value={progress.now} max={progress.total} aria-label="تقدم التدريب" />
            </div>
          </section>

          <nav className="filters" aria-label="أقسام المتابعة">
            {TABS.map((t) => (
              <Link key={t.key} href={link(p.id, t.key)} aria-current={tab === t.key ? 'page' : undefined}>
                {t.label}
              </Link>
            ))}
          </nav>

          {tab === 'work' ? (
            <section className="panel" aria-label="الخطة والتسليمات">
              {plan.length ? (
                <ul className="rows plan">
                  {plan.map((o) => (
                    <li key={`${o.week_from}-${o.title}`}>
                      <span className="plan-weeks">
                        أسبوع {numberLabel(o.week_from)}–{numberLabel(o.week_to)}
                      </span>
                      <strong>{o.title}</strong>
                      <span className="hint">{o.deliverable}</span>
                      <span className="pill off">
                        {progress.now < o.week_from ? 'لسه' : progress.now > o.week_to ? 'خلصت مدته' : 'شغال عليه'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <h3>التسليمات</h3>
              {p.deliverables.length === 0 ? <p className="hint">لسه مفيش تسليمات.</p> : null}
              <ul className="rows">
                {p.deliverables.map((d) => (
                  <li key={d.id}>
                    <div className="row-head">
                      <a href={d.link} rel="noreferrer noopener" target="_blank" className="tap">
                        {d.title}
                      </a>
                      <span className={`pill ${d.accepted ? 'on' : 'off'}`}>
                        {d.accepted === null ? 'محتاج مراجعة' : d.accepted ? 'اتقبل' : 'محتاج تعديل'}
                      </span>
                    </div>
                    {d.accepted === null ? (
                      <form action={workReviewAction} className="form review-box">
                        {back}
                        <input type="hidden" name="id" value={d.id} />
                        <label htmlFor={`f-${d.id}`}>ملاحظتك على التسليم</label>
                        <textarea id={`f-${d.id}`} name="feedback" rows={2} maxLength={1000} />
                        <label className="check">
                          <input type="checkbox" name="portfolio" />
                          <span>يظهر في بورتفوليو المتدرب</span>
                        </label>
                        <button className="button" type="submit" name="accepted" value="yes">
                          اقبل
                        </button>
                        <button className="button secondary" type="submit" name="accepted" value="no">
                          محتاج تعديل
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {tab === 'mentor' ? (
            <section className="panel" aria-label="تقييمات المدرب">
              {p.mentor_reviews.length === 0 ? <p className="hint">مفيش تقييمات مجدولة.</p> : null}
              <ul className="rows">
                {p.mentor_reviews.map((r) => (
                  <li key={r.id}>
                    <p>
                      أسبوع {numberLabel(r.week_no)} —{' '}
                      {r.rating ? `${RATINGS[r.rating]}: ${r.note ?? ''}` : `ميعاده ${dateLabel(r.due_on)}`}
                    </p>
                    {r.rating || p.status !== 'active' ? null : (
                      <form action={mentorAction} className="form review-box">
                        {back}
                        <input type="hidden" name="id" value={r.id} />
                        <label htmlFor={`r-${r.id}`}>ماشي إزاي؟</label>
                        <select id={`r-${r.id}`} name="rating" defaultValue="">
                          <option value="">اختار</option>
                          {Object.entries(RATINGS).map(([code, label]) => (
                            <option key={code} value={code}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <label htmlFor={`n-${r.id}`}>ملاحظة (10 حروف على الأقل)</label>
                        <textarea id={`n-${r.id}`} name="note" rows={2} maxLength={1000} />
                        <button className="button secondary" type="submit">
                          سجّل التقييم
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {tab === 'pay' ? (
            <section className="panel" aria-label="المكافآت">
              <ul className="rows">
                {p.stipends.map((s) => (
                  <li key={s.id} className="row-head">
                    <p>
                      دفعة {numberLabel(s.period_no)}: {numberLabel(s.amount)} جنيه يوم {dateLabel(s.due_on)}
                    </p>
                    <span className={`pill ${s.status === 'confirmed' ? 'on' : 'off'}`}>{STIPEND_STATUS[s.status] ?? s.status}</span>
                    {s.status === 'due' || s.status === 'disputed' ? (
                      <form action={paidAction}>
                        {back}
                        <input type="hidden" name="id" value={s.id} />
                        <button className="button secondary" type="submit">
                          دفعتها
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {tab === 'end' ? (
            <section className="panel" aria-label="النهاية">
              {p.status !== 'active' ? (
                <p>{p.status === 'pending_terms' ? 'المتدرب لسه ما وافقش على الشروط.' : 'التدريب ده خلص.'}</p>
              ) : (
                <form action={endAction} className="form review-box">
                  {back}
                  <input type="hidden" name="id" value={p.id} />
                  <label htmlFor="outcome">النتيجة</label>
                  <select id="outcome" name="outcome" defaultValue="">
                    <option value="">اختار</option>
                    {Object.entries(END_OUTCOMES).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="recommendation">التوصية (30 حرف على الأقل، لو اخترت توصية)</label>
                  <textarea id="recommendation" name="recommendation" rows={3} maxLength={2000} />
                  <button className="button secondary" type="submit">
                    أنهِ التدريب
                  </button>
                </form>
              )}
            </section>
          ) : null}
        </>
      )}
    </main>
  );
}
