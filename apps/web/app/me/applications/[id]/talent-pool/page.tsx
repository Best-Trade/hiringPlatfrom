import Link from 'next/link';
import { ApiError } from '../../../../../lib/api';
import { unwrapForPage } from '../../../../../lib/candidate';
import { requireAccessToken } from '../../../../../lib/session';
import { getPoolOffer } from '../../../../../lib/talent';
import { joinPoolAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'بنك المواهب — وظفني', robots: { index: false, follow: false } };

export default async function JoinPool({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const here = `/me/applications/${encodeURIComponent(id)}/talent-pool`;
  const token = await requireAccessToken(here);
  let offer: { granted: boolean; text_version: string | null; body_ar: string | null } | null = null;
  try {
    offer = unwrapForPage(await getPoolOffer(id, token), here);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  return (
    <main className="card-page">
      <p className="crumb">
        <Link href="/me/applications">← طلباتي</Link>
      </p>
      <h1>بنك مواهب الشركة</h1>
      {sp.problem ? (
        <p className="error" role="alert">
          {sp.problem === 'agree' ? 'علّم على الموافقة الأول.' : 'مقدرناش نسجّل موافقتك. جرّب تاني.'}
        </p>
      ) : null}
      {!offer || (!offer.granted && !offer.text_version) ? (
        <p className="error" role="alert">
          الموافقة دي مش متاحة دلوقتي.
        </p>
      ) : offer.granted ? (
        <>
          <p className="notice" role="status">
            إنت موافق إن الشركة دي تحتفظ بملفك.
          </p>
          <p className="crumb">
            <Link href="/me/privacy">اسحب الموافقة من «موافقاتي»</Link>
          </p>
        </>
      ) : (
        <form action={joinPoolAction} className="form">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="version" value={offer.text_version ?? ''} />
          <p className="prose">{offer.body_ar}</p>
          <label className="check">
            <input type="checkbox" name="agree" />
            <span>أيوه، موافق</span>
          </label>
          <p className="hint">دي موافقة اختيارية، ورفضها ما بيأثرش على طلبك.</p>
          <button className="button" type="submit">
            سجّل موافقتي
          </button>
        </form>
      )}
    </main>
  );
}
