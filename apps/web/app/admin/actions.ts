'use server';

import { redirect } from 'next/navigation';
import { clearAdminSession, readAdminRefreshToken } from '../../lib/admin-session';
import { staffLogout } from '../../lib/company';

export async function adminLogout(): Promise<void> {
  const rt = await readAdminRefreshToken();
  if (rt) await staffLogout(rt).catch(() => undefined);
  await clearAdminSession();
  redirect('/admin/login');
}
