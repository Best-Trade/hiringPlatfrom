import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { ApiError, apiFetch } from '../../../../../lib/api';
import { requireStaffToken } from '../../../../../lib/staff-session';
import { UUID } from '../../staff-act';

export const dynamic = 'force-dynamic';

// A POST from the onboarding page (each download is written to the access log). The cookie is SameSite=Lax.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const employee = req.nextUrl.searchParams.get('employee') ?? '';
  const here = UUID.test(employee) ? `/employer/employees/${employee}/onboarding` : '/employer/employees';
  if (!UUID.test(id)) redirect(here);
  const token = await requireStaffToken(here);
  let res: Response;
  try {
    res = await apiFetch(`/v1/employer/onboarding-items/${id}/open`, { method: 'POST', token });
  } catch (e) {
    if (!(e instanceof ApiError)) console.error(JSON.stringify({ event: 'employee_document_download_failed' }));
    redirect(`${here}?problem=failed`);
  }
  if (res.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(here)}`);
  if (!res.ok) redirect(`${here}?problem=${res.status === 403 ? 'forbidden' : 'failed'}`);
  const headers = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  for (const name of ['content-type', 'content-disposition']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { headers });
}
