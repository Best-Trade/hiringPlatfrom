import { call } from './candidate';

export interface CvState {
  has_cv: boolean;
  size_bytes?: number;
  uploaded_at?: string;
}
export const getMyCv = (token: string) => call<CvState>('/v1/me/cv', { token });
export const uploadMyCv = (form: FormData, token: string) => call<CvState>('/v1/me/cv', { method: 'POST', token, form });
export const deleteMyCv = (token: string) => call<unknown>('/v1/me/cv', { method: 'DELETE', token });
