'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ApiError } from '../../../lib/api';
import { inviteTeamMember, newTeamPasswordLink } from '../../../lib/company';
import { EMPLOYER_PROBLEMS } from '../../../lib/employer-problems';
import { requireStaffToken } from '../../../lib/staff-session';

export interface InviteState {
  error?: string;
  /** A credential: answered to this form only, never put in an address or a cookie. */
  invited?: { email: string; link: string };
}

const HERE = '/employer/team';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function inviteTeamAction(_prev: InviteState, form: FormData): Promise<InviteState> {
  const token = await requireStaffToken(HERE);
  const email = String(form.get('email') ?? '').trim();
  const role = String(form.get('role') ?? '');
  const jobIds = form
    .getAll('job_ids')
    .map(String)
    .filter((j) => UUID.test(j));
  if (!EMAIL.test(email) || email.length > 254) return { error: EMPLOYER_PROBLEMS.email_bad };
  if (role !== 'recruiter' && role !== 'dept_manager') return { error: EMPLOYER_PROBLEMS.role_bad };
  try {
    const r = await inviteTeamMember({ email, role, ...(role === 'dept_manager' && jobIds.length ? { job_ids: jobIds } : {}) }, token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(HERE)}`);
      return { error: EMPLOYER_PROBLEMS[r.problem.code] ?? r.problem.message_ar };
    }
    revalidatePath(HERE);
    return { invited: { email, link: r.data.setup_link } };
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نوصّل للخدمة دلوقتي. جرّب تاني.' };
    throw e;
  }
}

export interface MemberLinkState {
  error?: string;
  /** A credential, as above. */
  link?: string;
}

export async function memberLinkAction(_prev: MemberLinkState, form: FormData): Promise<MemberLinkState> {
  const token = await requireStaffToken(HERE);
  const id = String(form.get('id') ?? '');
  if (!UUID.test(id)) return { error: 'العضو مش موجود.' };
  try {
    const r = await newTeamPasswordLink(id, token);
    if (!r.ok) {
      if (r.problem.status === 401) redirect(`/employer/session/refresh?next=${encodeURIComponent(HERE)}`);
      return { error: EMPLOYER_PROBLEMS[r.problem.code] ?? r.problem.message_ar };
    }
    return { link: r.data.setup_link };
  } catch (e) {
    if (e instanceof ApiError) return { error: 'مقدرناش نعمل اللينك دلوقتي. جرّب تاني.' };
    throw e;
  }
}
