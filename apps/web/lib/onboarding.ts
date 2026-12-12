import { call } from './candidate';

export interface MyItem {
  id: string;
  company_name: string;
  title: string;
  kind: 'document' | 'task';
  status: 'pending' | 'uploaded' | 'accepted' | 'rejected' | 'done';
  reject_note: string | null;
}
export const myOnboarding = (token: string) => call<MyItem[]>('/v1/me/onboarding', { token });
export const uploadMyDocument = (id: string, form: FormData, token: string) =>
  call<MyItem>(`/v1/me/onboarding/${encodeURIComponent(id)}/upload`, { method: 'POST', token, form });
