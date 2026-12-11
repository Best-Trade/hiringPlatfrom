// "Where to go after sign-in" comes from the address bar, so it is untrusted: only a path on this site is accepted.
// Anything else (another host, //host, a backslash trick, a control character) falls back to the default.

export function safeNext(value: string | string[] | null | undefined, fallback = '/me/applications'): string {
  const v = Array.isArray(value) ? value[0] : value;
  if (!v || v.length > 300) return fallback;
  if (!v.startsWith('/') || v.startsWith('//') || v.includes('\\')) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) return fallback;
  return v;
}

/** The same, for the company screens: only a path under /employer. */
export function safeEmployerNext(value: string | string[] | null | undefined): string {
  const v = safeNext(value, '/employer');
  return v === '/employer' || v.startsWith('/employer/') || v.startsWith('/employer?') ? v : '/employer';
}

/** The same, for the admin screens: only a path under /admin. */
export function safeAdminNext(value: string | string[] | null | undefined): string {
  const v = safeNext(value, '/admin');
  return v === '/admin' || v.startsWith('/admin/') ? v : '/admin';
}
