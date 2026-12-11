'use server';

import { redirect } from 'next/navigation';
import { decideIntern } from '../../../../lib/internships';
import { staffAct, UUID } from '../../employees/staff-act';

export async function internDecisionAction(form: FormData): Promise<void> {
  const internship = String(form.get('internship') ?? '');
  if (!UUID.test(internship)) redirect('/employer/internships');
  const decision = String(form.get('decision') ?? '');
  await staffAct(`/employer/internships/${internship}`, (t) =>
    decideIntern(String(form.get('application') ?? ''), { decision, ...(decision === 'reject' ? { reason_code: 'not_selected' } : {}) }, t),
  );
}
