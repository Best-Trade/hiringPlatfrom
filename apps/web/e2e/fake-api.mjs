// A stand-in for the API, so the browser tests need no database. Synthetic data only.
//  - GET /v1/public/jobs: q=none gives an empty list, q=boom a server error, a cursor the second page.
//  - GET /v1/public/jobs/{slug}: synthetic-1, synthetic-2; "closed-job" answers 410, anything else 404.
//    The job answer carries fit_hint with a match_score on purpose: the candidate screens must never show it (rule C1).
//  - Candidate state is kept per phone, so parallel tests that use different numbers never touch each other.
//    A number ending in 9999 has used its whole weekly quota; one ending in 8888 has already applied to synthetic-1.
import { createServer } from 'node:http';
import process from 'node:process';
import { URL } from 'node:url';

const port = Number(process.env.FAKE_API_PORT ?? 3101);
const job = (n, extra) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  slug: `synthetic-${n}`,
  title: 'وظيفة تجريبية',
  description: 'وصف تجريبي',
  category: 'sales',
  city: 'القاهرة',
  area: null,
  employment_type: 'full_time',
  workplace: 'onsite',
  schedule: { work_days: [0, 1, 2, 3, 4], start_time: '09:00', end_time: '17:00', shift: 'none', weekly_hours: 40 },
  salary: null,
  company_name: 'شركة تجريبية',
  industry: null,
  published_at: '2026-12-01T10:00:00.000Z',
  expires_at: null,
  typical_response_days: null,
  ...extra,
});
const JOBS = {
  'synthetic-1': job(1, { title: 'مندوب مبيعات تجريبي', salary: { min: 8000, max: 10000, basis: 'net' }, typical_response_days: 3 }),
  'synthetic-2': job(2, { title: 'مصمم تجريبي', company_name: null, workplace: 'remote', employment_type: 'part_time' }),
};
const byId = (id) => Object.values(JOBS).find((j) => j.id === id);
const Q_YESNO = '10000000-0000-4000-8000-000000000001';
const Q_TEXT = '10000000-0000-4000-8000-000000000002';
const REQ = '20000000-0000-4000-8000-000000000001';

const apps = new Map(); // phone -> [{id, job, status, submitted_at}]
const keys = new Map(); // phone:key -> application
const consents = new Set();
const mine = (phone) => {
  if (!apps.has(phone)) apps.set(phone, phone.endsWith('8888') ? [mkApp(JOBS['synthetic-1'])] : []);
  return apps.get(phone);
};
let seq = 0;
const mkApp = (j) => ({
  id: `30000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
  job: j,
  status: 'submitted',
  status_label_ar: 'اتبعت',
  submitted_at: '2026-12-05T10:00:00.000Z',
  next_step: null,
  can_withdraw: true,
});
const quota = (phone) => ({
  used: phone.endsWith('9999') ? 5 : mine(phone).length,
  weekly_limit: 5,
  resets_at: '2026-12-12T00:00:00.000Z',
});
const problem = (res, status, code, message_ar, extra = {}) => {
  res.statusCode = status;
  res.setHeader('content-type', 'application/problem+json');
  res.end(JSON.stringify({ type: 'about:blank', title: code, status, code, message_ar, ...extra }));
};
const readBody = (req) =>
  new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => (d += c));
    req.on('end', () => {
      try {
        resolve(d ? JSON.parse(d) : {});
      } catch {
        resolve({});
      }
    });
  });

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;
  res.setHeader('content-type', 'application/json');

  if (path === '/v1/public/jobs') {
    const q = url.searchParams.get('q');
    if (q === 'boom') return problem(res, 500, 'internal_error', 'خطأ');
    const facets = { category: {}, city: {}, employment_type: {}, workplace: {} };
    if (q === 'none') return res.end(JSON.stringify({ items: [], facets, next_cursor: null }));
    if (url.searchParams.get('cursor'))
      return res.end(JSON.stringify({ items: [job(3, { title: 'محاسب تجريبي' })], facets, next_cursor: null }));
    return res.end(JSON.stringify({ items: [JOBS['synthetic-1'], JOBS['synthetic-2']], facets, next_cursor: 'page-2' }));
  }

  const slug = /^\/v1\/public\/jobs\/([^/]+)$/.exec(path)?.[1];
  if (slug) {
    if (slug === 'closed-job') return problem(res, 410, 'job_not_open', 'الوظيفة دي مش متاحة دلوقتي.');
    if (!JOBS[slug]) return problem(res, 404, 'not_found', 'مش موجود.');
    return res.end(JSON.stringify({ ...JOBS[slug], job_posting_jsonld: null, fit_hint: { match_score: 87, reasons: ['خبرة مناسبة'] } }));
  }

  if (path === '/v1/auth/otp/request') {
    const b = await readBody(req);
    if (!/^\+201[0125][0-9]{8}$/.test(b.phone_e164 ?? '')) return problem(res, 400, 'invalid_phone', 'رقم الموبايل مش صح.');
    if (b.phone_e164.endsWith('7777')) return problem(res, 429, 'too_many_requests', 'طلبات كتير. استنى شوية وحاول تاني.');
    res.statusCode = 202;
    return res.end('{}');
  }
  if (path === '/v1/auth/otp/verify') {
    const b = await readBody(req);
    if (b.code !== '123456') return problem(res, 401, 'invalid_otp', 'الكود مش صح.');
    return res.end(
      JSON.stringify({ access_token: `at-${b.phone_e164}`, refresh_token: `rt-${b.phone_e164}-0000000000000000`, expires_in: 900 }),
    );
  }
  if (path === '/v1/auth/refresh') {
    const b = await readBody(req);
    const phone = /^rt-(\+\d+)-/.exec(b.refresh_token ?? '')?.[1];
    if (!phone) return problem(res, 401, 'invalid_refresh_token', 'سجّل دخول تاني.');
    return res.end(JSON.stringify({ access_token: `at-${phone}`, refresh_token: `rt-${phone}-${Date.now()}000`, expires_in: 900 }));
  }
  if (path === '/v1/auth/logout') {
    res.statusCode = 204;
    return res.end();
  }

  if (path.startsWith('/v1/me/')) {
    const phone = /^Bearer at-(\+\d+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!phone) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    if (path === '/v1/me/application-quota') return res.end(JSON.stringify(quota(phone)));
    if (path === '/v1/me/applications' && req.method === 'GET') return res.end(JSON.stringify(mine(phone)));
    const form = /^\/v1\/me\/jobs\/([^/]+)\/apply-form$/.exec(path);
    if (form) {
      const j = byId(form[1]);
      if (!j) return problem(res, 404, 'not_found', 'مش موجود.');
      return res.end(
        JSON.stringify({
          job_id: j.id,
          questions: [
            { id: Q_YESNO, qtype: 'yes_no', prompt: 'عندك رخصة قيادة؟', required: true },
            { id: Q_TEXT, qtype: 'text', prompt: 'ليه عايز الوظيفة دي؟', required: false },
          ],
          confirm_requirements: [{ id: REQ, kind: 'must', text: 'خبرة سنتين في المبيعات' }],
          consent: {
            purpose: 'application_processing',
            text_version: 'v1',
            body_ar: 'نص الموافقة التجريبي.',
            policy_version: 'p1',
            policy_url: 'https://example.test/privacy',
            has_active_consent: consents.has(phone),
          },
          already_applied: mine(phone).some((a) => a.job.id === j.id),
          quota: quota(phone),
        }),
      );
    }
    if (path === '/v1/me/consents' && req.method === 'POST') {
      consents.add(phone);
      res.statusCode = 201;
      return res.end('{}');
    }
    if (path === '/v1/me/applications' && req.method === 'POST') {
      const b = await readBody(req);
      const j = byId(b.job_id);
      if (!j) return problem(res, 404, 'not_found', 'مش موجود.');
      if (!b.consent?.text_version) return problem(res, 422, 'consent_required', 'لازم توافق.');
      const need = [Q_YESNO].filter((id) => !(b.answers ?? []).some((a) => a.question_id === id));
      if (!(b.requirement_answers ?? []).some((a) => a.requirement_id === REQ)) need.push(REQ);
      if (need.length) return problem(res, 422, 'answers_missing', 'في أسئلة ناقصة.', { problem_ids: need });
      const k = `${phone}:${b.idempotency_key}`;
      if (keys.has(k)) {
        res.statusCode = 200;
        return res.end(JSON.stringify(keys.get(k)));
      }
      if (quota(phone).used >= 5) return problem(res, 429, 'weekly_application_limit_reached', 'خلّصت حصة التقديم لهذا الأسبوع.');
      if (mine(phone).some((a) => a.job.id === j.id)) return problem(res, 409, 'already_applied', 'إنت قدّمت قبل كده.');
      const a = mkApp(j);
      mine(phone).push(a);
      keys.set(k, a);
      res.statusCode = 201;
      return res.end(JSON.stringify(a));
    }
    const wd = /^\/v1\/me\/applications\/([^/]+)\/withdraw$/.exec(path);
    if (wd && req.method === 'POST') {
      const a = mine(phone).find((x) => x.id === wd[1]);
      if (!a) return problem(res, 404, 'not_found', 'مش موجود.');
      if (!a.can_withdraw) return problem(res, 409, 'application_not_withdrawable', 'مينفعش.');
      a.status = 'withdrawn';
      a.status_label_ar = 'سحبت الطلب';
      a.can_withdraw = false;
      return res.end(JSON.stringify(a));
    }
  }
  problem(res, 404, 'not_found', 'مش موجود.');
}).listen(port, '127.0.0.1');
