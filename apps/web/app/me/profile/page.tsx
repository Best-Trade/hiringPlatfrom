import Link from 'next/link';
import { ApiError } from '../../../lib/api';
import { unwrapForPage } from '../../../lib/candidate';
import { FACT_STATUS, FACT_TYPES } from '../../../lib/labels';
import { getProfile, type Fact } from '../../../lib/profile';
import { requireAccessToken } from '../../../lib/session';
import { factAction } from './actions';
import { ProfileForm } from './profile-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ملفي — منصة التوظيف بالدليل' };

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
  const profile = await load(await requireAccessToken(HERE));
  return (
    <main>
      <h1>ملفي</h1>
      <p className="crumb">
        <Link href="/me/applications">طلباتي</Link>
      </p>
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
        <>
          <p>ملفك مكتمل بنسبة {profile.completeness_pct}%.</p>
          {profile.needs_refresh ? <p className="notice">بياناتك بقالها أكتر من 6 شهور. راجعها واحفظها.</p> : null}
          <p>
            رقمك: <span dir="ltr">{profile.phone_e164}</span>
          </p>
          <ProfileForm profile={profile} />

          <h2>معلومات عنك</h2>
          {profile.facts.length === 0 ? (
            <p className="hint">لسه مفيش معلومات متسجلة.</p>
          ) : (
            <ul className="plain">
              {profile.facts.map((f) => (
                <li key={f.id} className="job">
                  <h3>{FACT_TYPES[f.fact_type] ?? f.fact_type}</h3>
                  <p>{text(f)}</p>
                  <p className="hint">{FACT_STATUS[f.status] ?? f.status}</p>
                  <form action={factAction} className="form">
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
        </>
      )}
    </main>
  );
}
