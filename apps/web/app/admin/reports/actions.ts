'use server';

import { redirect } from 'next/navigation';
import { decideReport } from '../../../lib/admin';
import { actAsAdmin } from '../../../lib/admin-page';

const HERE = '/admin/reports';

export async function decideReportAction(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const decision = form.get('decision') === 'upheld' ? 'upheld' : 'dismissed';
  const resolution = String(form.get('note') ?? '').trim();
  if (resolution.length < 10) redirect(`${HERE}?problem=note_required`);
  await actAsAdmin(HERE, (t) => decideReport(id, { decision, resolution }, t));
}
