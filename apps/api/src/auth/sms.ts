import { ConsoleSmsSender, DisabledSmsSender, type SmsSender } from './otp.js';

/**
 * A real SMS provider behind the SmsSender interface. Twilio Programmable Messaging (REST, called with fetch, so it runs on
 * Node and on Workers). Another provider is one more class here and one more value of SMS_PROVIDER; nothing else changes.
 *
 * The phone number and the code are never logged; a provider failure surfaces only as an error code with the HTTP status.
 */
export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  /** A sender number or alphanumeric sender id. Either this or messagingServiceSid. */
  from?: string;
  messagingServiceSid?: string;
  timeoutMs?: number;
}

export class SmsProviderError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'SmsProviderError';
  }
}

export const otpMessage = (code: string): string => `كود الدخول: ${code}\nماتقولوش لحد، حتى لو قال إنه من المنصة.`;

export class TwilioSmsSender implements SmsSender {
  constructor(
    private readonly cfg: TwilioConfig,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {
    if (!cfg.from && !cfg.messagingServiceSid) throw new Error('twilio needs a sender (from or messaging service)');
  }

  sendOtp(phone: string, code: string): Promise<void> {
    return this.sendText(phone, otpMessage(code));
  }

  async sendText(phone: string, body: string): Promise<void> {
    const form = new URLSearchParams({ To: phone, Body: body });
    if (this.cfg.messagingServiceSid) form.set('MessagingServiceSid', this.cfg.messagingServiceSid);
    else form.set('From', this.cfg.from!);
    let res: Response;
    try {
      res = await this.fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.cfg.accountSid)}/Messages.json`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${btoa(`${this.cfg.accountSid}:${this.cfg.authToken}`)}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 10_000),
      });
    } catch {
      throw new SmsProviderError('sms_provider_unreachable');
    }
    if (!res.ok) throw new SmsProviderError(`sms_provider_status_${res.status}`);
  }
}

export interface SmsEnv {
  SMS_PROVIDER: 'console' | 'disabled' | 'twilio';
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM?: string;
  TWILIO_MESSAGING_SERVICE_SID?: string;
}

/** Picks the sender from the validated environment (config/env.ts refuses console outside local and anything but a real provider in production). */
export function createSmsSender(env: SmsEnv, fetchFn?: typeof fetch): SmsSender {
  switch (env.SMS_PROVIDER) {
    case 'console':
      return new ConsoleSmsSender();
    case 'disabled':
      return new DisabledSmsSender();
    case 'twilio':
      return new TwilioSmsSender(
        {
          accountSid: env.TWILIO_ACCOUNT_SID!,
          authToken: env.TWILIO_AUTH_TOKEN!,
          from: env.TWILIO_FROM,
          messagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID,
        },
        fetchFn,
      );
  }
}
