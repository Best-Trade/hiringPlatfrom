import Link from 'next/link';
import { ApiError } from '../../../lib/api';
import { unwrapForPage } from '../../../lib/candidate';
import { FACT_STATUS, FACT_TYPES } from '../../../lib/labels';
import { getMyCv } from '../../../lib/cv';
import { getProfile, type Fact } from '../../../lib/profile';
import { requireAccessToken } from '../../../lib/session';
import { factAction } from './actions';
import { CvBox } from './cv-box';
import { ProfileForm } from './profile-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ملفي — وظفني' };

const HERE = '/me/profile';

const text = (f: Fact) =>
  Object.values(f.value)
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .join(' — ');

async function load(token: string) {
  try {
    return unwrapForPage(await getProfile(token), HERE);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return null;
  }
}

export default async function MyProfile({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = await requireAccessToken(HERE);
  const profile = await load(token);
  const cv = await getMyCv(token).catch(() => null);
  return (
    <main className="wide">
      <h1>ملفي</h1>
      {sp.problem ? (
        <p className="error" role="alert">
          مقدرناش ننفّذ الخطوة. جرّب تاني.
        </p>
      ) : null}
      {!profile ? (
        <p className="error" role="alert">
          مقدرناش نحمّل ملفك دلوقتي. جرّب تاني.
        </p>
      ) : (
        <div className="split">
          <div className="split-side">
            <section className="panel">
              <h2>قوة البروفايل</h2>
              <p>ملفك مكتمل بنسبة {profile.completeness_pct}%.</p>
              <progress value={profile.completeness_pct} max={100} aria-label="اكتمال الملف" />
              <p className="hint">
                رقمك: <span dir="ltr">{profile.phone_e164}</span>
              </p>
            </section>
            <section className="panel">
              <ul className="rows">
                <li>
                  <Link href="/me/applications">طلباتي</Link>
                </li>
                <li>
                  <Link href="/me/privacy">موافقاتي وبياناتي</Link>
                </li>
              </ul>
            </section>
          </div>
          <div className="split-main">
            {profile.needs_refresh ? <p className="notice">بياناتك بقالها أكتر من 6 شهور. راجعها واحفظها.</p> : null}
            <section className="panel">
              <h2>البيانات الأساسية</h2>
              <ProfileForm profile={profile} />
            </section>
            <CvBox has={cv?.ok ? cv.data.has_cv : false} uploadedAt={cv?.ok ? cv.data.uploaded_at : undefined} />
            <section className="panel">
              <h2>معلومات عنك</h2>
              {profile.facts.length === 0 ? (
                <p className="hint">لسه مفيش معلومات متسجلة.</p>
              ) : (
                <ul className="rows">
                  {profile.facts.map((f) => (
                    <li key={f.id}>
                      <h3>{FACT_TYPES[f.fact_type] ?? f.fact_type}</h3>
                      <p>{text(f)}</p>
                      <p className="hint">{FACT_STATUS[f.status] ?? f.status}</p>
                      <form action={factAction} className="inline-form">
                        <input type="hidden" name="id" value={f.id} />
                        {f.status === 'extracted' ? (
                          <button className="button" type="submit" name="action" value="confirm">
                            صح
                          </button>
                        ) : null}
                        <button className="button secondary" type="submit" name="action" value="delete">
                          امسحها
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
