import { redirect } from 'next/navigation';
import { ApiError, apiFetch } from '../../../../../lib/api';
import { requireStaffToken } from '../../../../../lib/staff-session';
import { UUID } from '../../../employees/staff-act';

export const dynamic = 'force-dynamic';

// A POST from the applicant page (each download is logged and shown to the candidate). The cookie is SameSite=Lax.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) redirect('/employer');
  const here = `/employer/applications/${id}`;
  const token = await requireStaffToken(here);
  let res: Response;
  try {
    res = await apiFetch(`/v1/company/applications/${id}/cv`, { method: 'POST', token });
  } catch (e) {
    if (!(e instanceof ApiError)) console.error(JSON.stringify({ event: 'cv_download_failed' }));
    redirect(`${here}?cv=failed`);
  }
  if (res.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(here)}`);
  if (!res.ok) redirect(`${here}?cv=${res.status === 404 ? 'none' : 'failed'}`);
  const headers = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  for (const name of ['content-type', 'content-disposition']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { headers });
}
