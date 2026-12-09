import { listCompanyJobs, listTeam, loadForPage } from '../../../lib/company';
import { teamRoleLabel, teamStatusLabel } from '../../../lib/labels';
import { Flash, NotReady, Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';
import { inviteTeamAction } from '../account-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'الفريق — منصة التوظيف بالدليل' };

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');

export default async function Team({ searchParams }: { searchParams: Promise<Sp> }) {
  const here = '/employer/team';
  const token = await requireStaffToken(here);
  const sp = await searchParams;
  const { data: team, forbidden, notReady } = await loadForPage(listTeam(token), here, { missingIsNotReady: true });
  const jobs = team ? await loadForPage(listCompanyJobs(token), here) : { data: null };
  const role = one(sp.role) === 'recruiter' ? 'recruiter' : one(sp.role) === 'dept_manager' ? 'dept_manager' : '';
  return (
    <main>
      <h1>الفريق</h1>
      <Flash sp={sp} done={{ invited: 'بعتنا الدعوة على الإيميل.' }} />
      {notReady ? (
        <NotReady what="إدارة الفريق" />
      ) : !team ? (
        <Unavailable here={here} forbidden={forbidden} what="الفريق" />
      ) : (
        <>
          {team.length === 0 ? (
            <section className="state" aria-live="polite">
              <p>لسه مفيش حد في الفريق غيرك.</p>
            </section>
          ) : (
            <ul className="jobs" aria-label="أعضاء الفريق">
              {team.map((m) => (
                <li key={m.id} className="job">
                  <h2>{m.name}</h2>
                  <p className="facts">{m.email}</p>
                  <p className="status">
                    {teamRoleLabel(m.role)} — {teamStatusLabel(m.status)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <h2>ادعو عضو جديد</h2>
          <form action={inviteTeamAction} className="form" noValidate>
            <label htmlFor="team-email">الإيميل</label>
            <input id="team-email" name="email" type="email" dir="ltr" autoComplete="off" defaultValue={one(sp.email)} />
            <label htmlFor="team-role">الدور</label>
            <select id="team-role" name="role" defaultValue={role}>
              <option value="" disabled>
                اختار الدور
              </option>
              <option value="recruiter">مسؤول توظيف</option>
              <option value="dept_manager">مدير قسم</option>
            </select>
            {jobs.data && jobs.data.length > 0 ? (
              <fieldset>
                <legend>الوظايف اللي يشوفها مدير القسم</legend>
                {jobs.data.map((j) => (
                  <label key={j.id} className="check">
                    <input type="checkbox" name="job_ids" value={j.id} /> {j.title}
                  </label>
                ))}
              </fieldset>
            ) : null}
            <button className="button" type="submit">
              ابعت الدعوة
            </button>
          </form>
        </>
      )}
    </main>
  );
}
