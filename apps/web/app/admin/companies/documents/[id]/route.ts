import { redirect } from 'next/navigation';
import { requireAdminToken } from '../../../../../lib/admin-session';
import { ApiError, apiFetch } from '../../../../../lib/api';

export const dynamic = 'force-dynamic';

const HERE = '/admin/companies/all';

// A POST from the companies page (each download is written to the audit log). The cookie is SameSite=Lax.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const token = await requireAdminToken(HERE);
  const { id } = await params;
  let res: Response;
  try {
    res = await apiFetch(`/v1/admin/company-documents/${encodeURIComponent(id)}/open`, { method: 'POST', token });
  } catch (e) {
    if (!(e instanceof ApiError)) console.error(JSON.stringify({ event: 'document_download_failed' }));
    redirect(`${HERE}?problem=failed`);
  }
  if (res.status === 401) redirect(`/admin/session/refresh?next=${encodeURIComponent(HERE)}`);
  if (!res.ok) redirect(`${HERE}?problem=failed`);
  const headers = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  for (const name of ['content-type', 'content-disposition']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { headers });
}
