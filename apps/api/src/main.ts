import { buildApp } from './app.js';
import { createPgDb } from './db/pg.js';
import { ConsoleSmsSender } from './auth/otp.js';

const secret = process.env.JWT_SECRET;
const pepper = process.env.OTP_PEPPER;
const url = process.env.DATABASE_URL;
const prod = process.env.NODE_ENV === 'production';
if (!secret || secret.length < 32) throw new Error('JWT_SECRET لازم يتحط (32 حرف على الأقل)');
if (!pepper || pepper.length < 32) throw new Error('OTP_PEPPER لازم يتحط (32 حرف على الأقل)');
if (!url) throw new Error('DATABASE_URL لازم يتحط');
// مزوّد الـ SMS لسه ما اتختارش: على الإنتاج مفيش تشغيل من غيره (كان هيطبع الأكواد في اللوج)
if (prod) throw new Error('مزوّد SMS لسه ما اتوصّلش. وصّله في main.ts قبل الإنتاج.');

const app = buildApp({ db: createPgDb(url), jwtSecret: secret, otpPepper: pepper, sms: new ConsoleSmsSender(), trustProxy: process.env.TRUST_PROXY === '1' });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
