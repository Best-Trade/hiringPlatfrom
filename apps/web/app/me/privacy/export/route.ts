import { redirect } from 'next/navigation';
import { ApiError } from '../../../../lib/api';
import { exportMyData } from '../../../../lib/privacy';
import { requireAccessToken } from '../../../../lib/session';

export const dynamic = 'force-dynamic';

// A POST from the privacy page. The session cookie is SameSite=Lax, so another site cannot send it.
export async function POST() {
  const token = await requireAccessToken('/me/privacy');
  let data: unknown;
  try {
    const r = await exportMyData(token);
    if (!r.ok) redirect('/session/refresh?next=%2Fme%2Fprivacy');
    data = r.data;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return new Response('مقدرناش نجهّز الملف دلوقتي. جرّب تاني.', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="my-data.json"',
      'cache-control': 'no-store',
    },
  });
}
