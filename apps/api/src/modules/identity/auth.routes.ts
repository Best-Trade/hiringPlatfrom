import type { AuthConfig, SmsSender } from '../../auth/otp.js';
import { readBody, type ModuleDeps } from '../../http/route-kit.js';
import type { Ctx, Router } from '../../types.js';
import { AuthService } from './auth.service.js';
import { OtpRequestBody, OtpVerifyBody, PasswordSetupBody, RefreshBody, StaffLoginBody } from './schemas.js';

export interface AuthDeps extends ModuleDeps {
  auth: AuthConfig;
  sms: SmsSender;
  clientIp: (c: Ctx) => string;
}

/** /v1/auth/*: every route here is public (listed in PUBLIC_ROUTES). */
export function registerAuthRoutes(app: Router, deps: AuthDeps): void {
  const service = new AuthService(deps.db, deps.auth, deps.sms, deps.log);

  app.post('/auth/otp/request', async (c) => {
    const body = await readBody(c, OtpRequestBody);
    await service.requestOtp(body.phone_e164, body.purpose, deps.clientIp(c));
    return c.json({ ok: true }, 202);
  });

  app.post('/auth/otp/verify', async (c) => {
    const body = await readBody(c, OtpVerifyBody);
    return c.json(await service.verifyOtp(body.phone_e164, body.code));
  });

  app.post('/auth/staff/login', async (c) => c.json(await service.staffLogin(await readBody(c, StaffLoginBody))));

  app.post('/auth/staff/password-setup', async (c) => {
    await service.setStaffPassword(await readBody(c, PasswordSetupBody));
    return c.body(null, 204);
  });

  app.post('/auth/refresh', async (c) => c.json(await service.refresh((await readBody(c, RefreshBody)).refresh_token)));

  app.post('/auth/logout', async (c) => {
    await service.logout((await readBody(c, RefreshBody)).refresh_token);
    return c.body(null, 204);
  });
}
