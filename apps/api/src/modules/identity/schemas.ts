import { z } from 'zod';

const Phone = z.string().regex(/^\+[1-9][0-9]{7,14}$/);
const SixDigits = z.string().regex(/^[0-9]{6}$/);

export const OtpRequestBody = z.object({ phone_e164: Phone, purpose: z.literal('login').default('login') });
export const OtpVerifyBody = z.object({ phone_e164: Phone, code: SixDigits });
export const RefreshBody = z.object({ refresh_token: z.string().min(20).max(200) });
export const StaffLoginBody = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(1).max(256),
    totp: SixDigits.optional(),
  })
  .strict();
export type StaffLoginBody = z.infer<typeof StaffLoginBody>;

/** setStaffPassword: from the one-time setup link an admin gave the staff member. 10 characters at least (NIST SP 800-63B). */
export const PasswordSetupBody = z
  .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password: z.string().min(10).max(256) })
  .strict();
export type PasswordSetupBody = z.infer<typeof PasswordSetupBody>;
