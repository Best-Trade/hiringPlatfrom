import Link from 'next/link';
import { ApiError } from '../../../lib/api';
import { unwrapForPage } from '../../../lib/candidate';
import { myOnboarding, type MyItem } from '../../../lib/onboarding';
import { ITEM_STATUS } from '../../../lib/post-hire';
import { requireAccessToken } from '../../../lib/session';
import { UploadForm } from './upload-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'استلامي — وظفني' };

const HERE = '/me/onboarding';

async function load(token: string): Promise<MyItem[] | null> {
  try {
    return unwrapForPage(await myOnboarding(token), HERE);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return null;
  }
}

export default async function MyOnboarding() {
  const items = await load(await requireAccessToken(HERE));
  const documents = items?.filter((i) => i.kind === 'document') ?? [];
  return (
    <main className="card-page">
      <p className="crumb">
        <Link href="/me/applications">← طلباتي</Link>
      </p>
      <h1>استلامي</h1>
      {!items ? (
        <p className="error" role="alert">
          مقدرناش نحمّل الصفحة دلوقتي. جرّب تاني.
        </p>
      ) : documents.length === 0 ? (
        <section className="state">
          <p>مفيش مستندات مطلوبة منك دلوقتي.</p>
        </section>
      ) : (
        <>
          <p>المستندات دي الشركة اللي اتعيّنت فيها محتاجاها. بتتمسح بعد مدة الاحتفاظ من قبولها.</p>
          <ul className="plain" aria-label="المستندات المطلوبة">
            {documents.map((i) => (
              <li key={i.id} className="panel">
                <div className="row-head">
                  <div>
                    <h2>{i.title}</h2>
                    <p className="hint">{i.company_name}</p>
                  </div>
                  <span className={`pill ${i.status === 'accepted' ? 'on' : 'off'}`}>
                    {i.status === 'uploaded' ? 'مستني المراجعة' : ITEM_STATUS[i.status]}
                  </span>
                </div>
                {i.reject_note ? <p className="error">{i.reject_note}</p> : null}
                {i.status === 'pending' || i.status === 'rejected' ? <UploadForm id={i.id} title={i.title} /> : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
