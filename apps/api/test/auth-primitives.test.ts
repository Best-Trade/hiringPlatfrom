// Password hashing, TOTP and the SMS provider adapter: the building blocks of staff/admin login and candidate OTP.
import assert from 'node:assert/strict';
import test from 'node:test';
import { constantTimeEqual, hashPassword, needsRehash, PBKDF2_ITERATIONS, verifyPassword } from '../src/auth/password.js';
import { base32Decode, base32Encode, currentStep, decryptTotpSecret, encryptTotpSecret, otpauthUri, parseTotpKey, totpCode, verifyTotp } from '../src/auth/totp.js';
import { createSmsSender, SmsProviderError, TwilioSmsSender, WhatsAppSender } from '../src/auth/sms.js';

test('P1 a password verifies against its own hash only; two hashes of one password differ (salt)', async () => {
  const h = await hashPassword('correct horse battery', 1000);
  assert.match(h, /^\$pbkdf2-sha256\$i=1000\$/);
  assert.equal(await verifyPassword('correct horse battery', h), true);
  assert.equal(await verifyPassword('correct horse batterY', h), false);
  assert.notEqual(h, await hashPassword('correct horse battery', 1000));
});
test('P2 a malformed or tampered hash is false, never an exception', async () => {
  for (const bad of ['', 'plain', '$pbkdf2-sha256$i=0$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '$argon2id$x', '$pbkdf2-sha256$i=99999999999$a$b']) {
    assert.equal(await verifyPassword('x', bad), false);
  }
});
test('P3 the default count is the Workers ceiling, and a weaker hash is flagged for rehash', async () => {
  assert.equal(PBKDF2_ITERATIONS, 100_000);
  assert.equal(needsRehash(await hashPassword('x', 1000)), true);
  assert.equal(needsRehash(await hashPassword('x')), false);
  assert.equal(needsRehash('garbage'), true);
});
test('P4 constant-time compare', () => {
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 0])), false);
});

// RFC 6238 appendix B, SHA1 seed "12345678901234567890"; 6 digits are the last 6 of the 8-digit vectors.
const RFC = new TextEncoder().encode('12345678901234567890') as Uint8Array<ArrayBuffer>;
test('T1 TOTP matches the RFC 6238 test vectors', async () => {
  for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037']] as const) {
    assert.equal(await totpCode(RFC, currentStep(t * 1000)), code);
  }
});
test('T2 a code is accepted one step either side, not two; non-digits are refused', async () => {
  const now = 1_700_000_000_000, s = currentStep(now);
  assert.equal(await verifyTotp(RFC, await totpCode(RFC, s), now), s);
  assert.equal(await verifyTotp(RFC, await totpCode(RFC, s - 1), now), s - 1);
  assert.equal(await verifyTotp(RFC, await totpCode(RFC, s + 1), now), s + 1);
  assert.equal(await verifyTotp(RFC, await totpCode(RFC, s - 2), now), null);
  assert.equal(await verifyTotp(RFC, '12345a', now), null);
  assert.equal(await verifyTotp(RFC, '1234567', now), null);
});
test('T3 base32 round trip and the otpauth URI', () => {
  assert.equal(base32Encode(RFC), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq'), RFC);
  assert.throws(() => base32Decode('1!'));
  assert.match(otpauthUri('Hiring', 'a@b.test', RFC), /^otpauth:\/\/totp\/Hiring%3Aa%40b\.test\?secret=GEZDGNBV.*&period=30$/);
});
test('T4 the secret is encrypted at rest; the wrong key or a flipped byte cannot read it', async () => {
  const key = parseTotpKey(Buffer.alloc(32, 7).toString('base64url'));
  const blob = await encryptTotpSecret(key, RFC);
  assert.equal(blob[0], 1);
  assert.ok(!Buffer.from(blob).includes(Buffer.from(RFC)));
  assert.deepEqual(await decryptTotpSecret(key, blob), RFC);
  await assert.rejects(decryptTotpSecret(parseTotpKey(Buffer.alloc(32, 8).toString('base64url')), blob));
  const t = new Uint8Array(blob); t[t.length - 1]! ^= 1;
  await assert.rejects(decryptTotpSecret(key, t));
  assert.throws(() => parseTotpKey(Buffer.alloc(16).toString('base64url')));
});

const SID = `AC${'1'.repeat(32)}`;
test('M1 Twilio: one POST with basic auth and a form body; the code is in the message', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}', { status: 201 }); }) as unknown as typeof fetch;
  await new TwilioSmsSender({ accountSid: SID, authToken: 'tok-tok-tok-tok-tok', from: '+15005550006' }, fake).sendOtp('+201100000001', '482913');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, `https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
  assert.equal((calls[0]!.init.headers as Record<string, string>).authorization, `Basic ${btoa(`${SID}:tok-tok-tok-tok-tok`)}`);
  const form = new URLSearchParams(String(calls[0]!.init.body));
  assert.equal(form.get('To'), '+201100000001'); assert.equal(form.get('From'), '+15005550006');
  assert.ok(form.get('Body')!.includes('482913'));
});
test('M2 Twilio failure is an error code only (no phone, no code, no token)', async () => {
  const s = (status: number) => new TwilioSmsSender({ accountSid: SID, authToken: 'secret-token-xyz', messagingServiceSid: `MG${'2'.repeat(32)}` },
    (async () => new Response('denied', { status })) as unknown as typeof fetch);
  const e = await s(401).sendOtp('+201100000001', '482913').catch((x) => x);
  assert.ok(e instanceof SmsProviderError); assert.equal(e.message, 'sms_provider_status_401');
  const down = new TwilioSmsSender({ accountSid: SID, authToken: 'x'.repeat(16), from: '+15005550006' }, (async () => { throw new Error('ECONNRESET +201100000001'); }) as unknown as typeof fetch);
  const e2 = await down.sendOtp('+201100000001', '482913').catch((x) => x);
  assert.equal(e2.message, 'sms_provider_unreachable');
});
test('M3 the factory picks the provider from the environment; twilio uses the messaging service when given', async () => {
  let body = '';
  const fake = (async (_u: string, init: RequestInit) => { body = String(init.body); return new Response('{}', { status: 201 }); }) as unknown as typeof fetch;
  const s = createSmsSender({ SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: 'x'.repeat(16), TWILIO_MESSAGING_SERVICE_SID: `MG${'2'.repeat(32)}` }, fake);
  await s.sendOtp('+201100000001', '111222');
  const f = new URLSearchParams(body); assert.equal(f.get('MessagingServiceSid'), `MG${'2'.repeat(32)}`); assert.equal(f.get('From'), null);
  assert.notEqual(createSmsSender({ SMS_PROVIDER: 'disabled' }).constructor, TwilioSmsSender);
});

const whatsapp = (calls: { url: string; init: RequestInit }[], answer = () => Response.json({ messages: [{ id: 'wamid.x' }] })) =>
  createSmsSender({ SMS_PROVIDER: 'whatsapp', WHATSAPP_TOKEN: 'tok-tok-tok-tok-tok', WHATSAPP_PHONE_NUMBER_ID: '123456789' }, (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer();
  }) as unknown as typeof fetch);
const sentBody = (c: { init: RequestInit }) => JSON.parse(String(c.init.body));
test('M4 WhatsApp: the code goes in an authentication template, in the body and the copy button', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const s = whatsapp(calls);
  assert.ok(s instanceof WhatsAppSender);
  await s.sendOtp('+201100000001', '482913');
  assert.equal(calls[0]!.url, 'https://graph.facebook.com/v27.0/123456789/messages');
  assert.equal((calls[0]!.init.headers as Record<string, string>).authorization, 'Bearer tok-tok-tok-tok-tok');
  const b = sentBody(calls[0]!);
  assert.equal(b.to, '+201100000001');
  assert.equal(b.template.name, 'login_code');
  assert.deepEqual(b.template.language, { code: 'ar' });
  assert.deepEqual(b.template.components.map((c: { parameters: { text: string }[] }) => c.parameters[0]!.text), ['482913', '482913']);
});
test('M5 WhatsApp: a notice uses its template with the link as the variable; the free text is not sent', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const s = whatsapp(calls);
  await s.sendText('+201100000001', 'free text', { kind: 'invitation', url: 'https://web.example.test/i/abc' });
  await s.sendText('+201100000001', 'free text', { kind: 'cancelled' });
  assert.equal(sentBody(calls[0]!).template.name, 'interview_invitation');
  assert.equal(sentBody(calls[0]!).template.components[0].parameters[0].text, 'https://web.example.test/i/abc');
  assert.equal(sentBody(calls[1]!).template.name, 'interview_cancelled');
  assert.deepEqual(sentBody(calls[1]!).template.components, []);
  assert.ok(!String(calls[0]!.init.body).includes('free text'));
});
test('M6 WhatsApp: a refusal carries the status and Meta\u2019s code only', async () => {
  const s = whatsapp([], () => Response.json({ error: { code: 132001, message: 'template +201100000001' } }, { status: 404 }));
  const e = await s.sendOtp('+201100000001', '482913').catch((x) => x);
  assert.ok(e instanceof SmsProviderError);
  assert.equal(e.message, 'sms_provider_status_404_code_132001');
});
