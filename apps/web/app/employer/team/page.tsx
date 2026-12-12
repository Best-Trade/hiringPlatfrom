import { listCompanyJobs, listTeam, loadForPage } from '../../../lib/company';
import { numberLabel, teamRoleLabel, teamStatusLabel } from '../../../lib/labels';
import { Unavailable } from '../../../lib/page-state';
import { requireStaffToken } from '../../../lib/staff-session';
import { InviteForm } from './invite-form';
import { MemberLink } from './member-link';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'الفريق والصلاحيات — وظفني' };

// What each role may do, as the API enforces it.
const PERMISSIONS: [string, boolean, boolean, boolean][] = [
  ['إنشاء وظايف وإرسالها للمراجعة', true, true, false],
  ['فتح بيانات التواصل مع المرشحين', true, true, false],
  ['نقل المرشحين بين المراحل', true, true, false],
  ['مشاهدة المتقدمين على وظايفه', true, true, true],
  ['دعوة أعضاء وإدارة الاشتراك', true, false, false],
];
const mark = (yes: boolean) => (yes ? '✓' : '—');

export default async function Team() {
  const here = '/employer/team';
  const token = await requireStaffToken(here);
  const { data: team, forbidden } = await loadForPage(listTeam(token), here);
  const jobs = team ? await loadForPage(listCompanyJobs(token), here) : { data: null };
  return (
    <main className="wide">
      <h1>الفريق والصلاحيات</h1>
      {!team ? (
        <Unavailable here={here} forbidden={forbidden} what="الفريق" />
      ) : (
        <>
          <section className="panel" aria-labelledby="members">
            <h2 id="members">أعضاء الفريق ({numberLabel(team.length)})</h2>
            <ul className="rows people team" aria-label="أعضاء الفريق">
              {team.map((m) => (
                <li key={m.id}>
                  <span className="avatar round" aria-hidden="true">
                    {m.name.trim().charAt(0)}
                  </span>
                  <div>
                    <h3>{m.name}</h3>
                    <p className="hint" dir="ltr">
                      {m.email}
                    </p>
                  </div>
                  <p>
                    {teamRoleLabel(m.role)} — {teamStatusLabel(m.status)}
                  </p>
                  {m.role !== 'company_owner' && m.status !== 'disabled' ? <MemberLink id={m.id} email={m.email} /> : null}
                </li>
              ))}
            </ul>
          </section>
          <div className="pair">
            <section className="panel" aria-labelledby="invite">
              <h2 id="invite">ادعو عضو جديد</h2>
              <InviteForm jobs={jobs.data ?? []} />
            </section>
            <section className="panel" aria-labelledby="perms">
              <h2 id="perms">الصلاحيات</h2>
              <table className="perms">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">الصلاحية</span>
                    </th>
                    <th scope="col">صاحب الشركة</th>
                    <th scope="col">توظيف</th>
                    <th scope="col">قسم</th>
                  </tr>
                </thead>
                <tbody>
                  {PERMISSIONS.map(([what, owner, recruiter, manager]) => (
                    <tr key={what}>
                      <th scope="row">{what}</th>
                      <td>{mark(owner)}</td>
                      <td>{mark(recruiter)}</td>
                      <td>{mark(manager)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </main>
  );
}
