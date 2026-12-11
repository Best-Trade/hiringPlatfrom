import { ConsoleSmsSender, DisabledSmsSender, type Notice, type SmsSender } from './otp.js';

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

export interface WhatsAppConfig {
  /** A permanent System User access token. */
  token: string;
  phoneNumberId: string;
  /** The language the templates were approved in. */
  language: string;
  /** Template names as approved in WhatsApp Manager. */
  templates: { otp: string; invitation: string; absence: string; cancelled: string; offer: string };
  timeoutMs?: number;
}

const GRAPH = 'https://graph.facebook.com/v27.0';
const text = (value: string) => ({ type: 'text', text: value });

/**
 * WhatsApp Business Platform (Cloud API). A business may only start a conversation with an approved template, so the
 * free-text body is not sent: the template holds the wording and gets the code or the link as its one variable.
 * Docs: https://developers.facebook.com/docs/whatsapp/business-management-api/authentication-templates/
 */
export class WhatsAppSender implements SmsSender {
  constructor(
    private readonly cfg: WhatsAppConfig,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

  /** An Authentication template with a copy-code button: the code goes in the body and again in the button. */
  sendOtp(phone: string, code: string): Promise<void> {
    return this.send(phone, this.cfg.templates.otp, [
      { type: 'body', parameters: [text(code)] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [text(code)] },
    ]);
  }

  async sendText(phone: string, _body: string, notice?: Notice): Promise<void> {
    if (!notice) throw new SmsProviderError('whatsapp_needs_a_template');
    await this.send(phone, this.cfg.templates[notice.kind], notice.url ? [{ type: 'body', parameters: [text(notice.url)] }] : []);
  }

  private async send(to: string, name: string, components: unknown[]): Promise<void> {
    let res: Response;
    try {
      res = await this.fetchFn(`${GRAPH}/${this.cfg.phoneNumberId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.cfg.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'template',
          template: { name, language: { code: this.cfg.language }, components },
        }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 10_000),
      });
    } catch {
      throw new SmsProviderError('sms_provider_unreachable');
    }
    if (res.ok) return;
    // Meta's numeric code says what is wrong (template name, token, number) and holds no personal data.
    const meta = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
    const detail = typeof meta?.error?.code === 'number' ? `_code_${meta.error.code}` : '';
    throw new SmsProviderError(`sms_provider_status_${res.status}${detail}`);
  }
}

export interface SmsEnv {
  SMS_PROVIDER: 'console' | 'disabled' | 'twilio' | 'whatsapp';
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_LANGUAGE?: string;
  WHATSAPP_OTP_TEMPLATE?: string;
  WHATSAPP_INVITATION_TEMPLATE?: string;
  WHATSAPP_ABSENCE_TEMPLATE?: string;
  WHATSAPP_CANCELLED_TEMPLATE?: string;
  WHATSAPP_OFFER_TEMPLATE?: string;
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
    case 'whatsapp':
      return new WhatsAppSender(
        {
          token: env.WHATSAPP_TOKEN!,
          phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!,
          language: env.WHATSAPP_LANGUAGE ?? 'ar',
          templates: {
            otp: env.WHATSAPP_OTP_TEMPLATE ?? 'login_code',
            invitation: env.WHATSAPP_INVITATION_TEMPLATE ?? 'interview_invitation',
            absence: env.WHATSAPP_ABSENCE_TEMPLATE ?? 'interview_absence',
            cancelled: env.WHATSAPP_CANCELLED_TEMPLATE ?? 'interview_cancelled',
            offer: env.WHATSAPP_OFFER_TEMPLATE ?? 'job_offer',
          },
        },
        fetchFn,
      );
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
