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
// Company data (synthetic). Three jobs: one published with applicants, one draft, one with no applicants.
const CJ_PUB = '40000000-0000-4000-8000-000000000001';
const CJ_DRAFT = '40000000-0000-4000-8000-000000000002';
const CJ_EMPTY = '40000000-0000-4000-8000-000000000003';
const CJ_DRAFT2 = '40000000-0000-4000-8000-000000000004';
const CJ_EMPTY2 = '40000000-0000-4000-8000-000000000005';
const cjob = (id, title, status, extra = {}) => ({
  id,
  slug: `c-${id.slice(-1)}`,
  status,
  title,
  description: 'وصف',
  category: 'sales',
  city: 'القاهرة',
  employment_type: 'full_time',
  workplace: 'onsite',
  counts: { applications: 2 },
  review: null,
  schedule: { work_days: [0, 1, 2], start_time: '09:00', end_time: '17:00', shift: 'none', weekly_hours: 40 },
  salary: { min: 8000, max: 10000, basis: 'net', structure: 'fixed', show_in_ad: false },
  confidential: false,
  track: 'standard',
  shortlist_size: 5,
  requirements: [
    { kind: 'must', text: 'خبرة سنتين', weight: 1, is_uncertain: true },
    { kind: 'nice', text: 'إنجليزي', weight: 1, is_uncertain: false },
  ],
  screening_questions: [{ qtype: 'choice', prompt: 'تفضّل أنهي فرع؟', options: ['القاهرة', 'الجيزة'], required: true }],
  ...extra,
});
let jobSeq = 0;
const CJOBS = {
  [CJ_PUB]: cjob(CJ_PUB, 'مندوب مبيعات (شركة)', 'published'),
  [CJ_DRAFT]: cjob(CJ_DRAFT, 'مسودة وظيفة', 'draft', {
    counts: {},
    review: { decision: 'return_to_company', reason_code: 'unclear', note: 'وضّح المرتب', decided_at: '2026-12-08T10:00:00.000Z' },
  }),
  [CJ_EMPTY]: cjob(CJ_EMPTY, 'وظيفة من غير متقدمين', 'published', { counts: { applications: 0 } }),
  [CJ_DRAFT2]: cjob(CJ_DRAFT2, 'مسودة وظيفة ٢', 'draft', {
    counts: {},
    review: { decision: 'return_to_company', reason_code: 'unclear', note: 'وضّح المرتب', decided_at: '2026-12-08T10:00:00.000Z' },
  }),
  [CJ_EMPTY2]: cjob(CJ_EMPTY2, 'وظيفة من غير متقدمين ٢', 'published', { counts: { applications: 0 } }),
};
const ACCT = new Map(); // staff -> subscription, verification, hide events and appeals of that account
const acct = (who) => {
  if (!ACCT.has(who))
    ACCT.set(who, {
      sub: {
        plan: { code: 'growth', name_ar: 'باقة النمو', max_open_jobs: 5, max_team_members: 3 },
        status: who === 'owner2' ? 'lapsed' : 'active',
        founding_partner: false,
        current_period_end: '2027-01-01T00:00:00.000Z',
        cancelled_at: null,
        payment_method: 'manual',
      },
      ver: {
        verification: 'not_submitted',
        expires_at: null,
        documents:
          who === 'owner2'
            ? []
            : [
                {
                  doc_type: 'commercial_register',
                  status: 'uploaded',
                  reason_code: null,
                  note: null,
                  uploaded_at: '2026-12-01T00:00:00.000Z',
                },
              ],
      },
      hides: [
        {
          id: '80000000-0000-4000-8000-000000000001',
          job_id: '40000000-0000-4000-8000-000000000001',
          reason_code: 'misleading',
          report_count: 3,
          created_at: '2026-12-08T10:00:00.000Z',
          response_due_at: '2026-12-12T10:00:00.000Z',
          company_response: null,
          responded_at: null,
          decision: null,
          decided_at: null,
        },
      ],
      team: [
        {
          id: '82000000-0000-4000-8000-000000000001',
          name: 'مالك الشركة',
          email: 'owner@example.test',
          role: 'company_owner',
          status: 'active',
        },
        { id: '82000000-0000-4000-8000-000000000002', name: 'منى', email: 'mona@example.test', role: 'recruiter', status: 'active' },
      ],
      hires: [
        { decision_id: '83000000-0000-4000-8000-000000000001', due_at: '2027-02-01', result: 'pending' },
        { decision_id: '83000000-0000-4000-8000-000000000002', due_at: '2026-11-01', result: 'retained_successful' },
      ],
      appeals: [
        {
          id: '81000000-0000-4000-8000-000000000001',
          kind: 'result_dispute',
          status: 'submitted',
          body: 'أنا شايف إن التقييم غلط',
          due_at: '2026-12-16T10:00:00.000Z',
          overdue: false,
          resolution_note: null,
          resolved_at: null,
          created_at: '2026-12-08T10:00:00.000Z',
        },
      ],
    });
  return ACCT.get(who);
};
const UNDO = new Map();
const IVS = new Map(); // application id -> interviews
for (const n of [15, 16]) {
  const id = `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  IVS.set(id, [
    {
      id: `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      status: 'confirmed',
      location: 'مكتب الشركة',
      slots: [],
      scheduled: { start: '2026-12-01T10:00:00.000Z', end: '2026-12-01T11:00:00.000Z' },
      confirm_deadline: null,
      link_expires_at: '2027-01-01T00:00:00.000Z',
    },
  ]);
}
let ivSeq = 0;
let undoSeq = 0;
const A1 = 'c0000000-0000-4000-8000-000000000001';
const A2 = 'c0000000-0000-4000-8000-000000000002';
const mkc = (id, name, status) => ({
  id,
  name,
  status,
  history: [{ from_status: null, to_status: status, changed_by_kind: 'candidate', changed_at: '2026-12-05T10:00:00.000Z' }],
});
const CAPPS = new Map([
  [A1, mkc(A1, 'أحمد م.', 'submitted')],
  [A2, mkc(A2, 'سارة ع.', 'withdrawn')],
]);
// One spare application per test and project, so the two browser projects never move the same one.
for (const n of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]) {
  const id = `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  CAPPS.set(id, mkc(id, `متقدم ${n}`, n >= 9 ? 'shortlisted' : 'submitted'));
}
const row = (id, name, status = 'submitted') => ({
  application_id: id,
  candidate_display_name: name,
  city: 'الجيزة',
  method: 'manual',
  status,
  scores: null,
  scores_status: 'pending',
  answered: '1/1',
  has_voice_interview: false,
  applied_at: '2026-12-05T10:00:00.000Z',
});
const rowOf = (a) => row(a.id, a.name, a.status);
const detailOf = (a) => ({
  ...rowOf(a),
  checks: [{ requirement: 'خبرة سنتين في المبيعات', kind: 'must', result: 'unverified', evidence_text: 'المتقدم قال أيوه' }],
  highlights: [],
  plus: null,
  minus: null,
  facts: [],
  answers: [{ question_id: Q_YESNO, prompt: 'عندك رخصة قيادة؟', qtype: 'yes_no', answer: true }],
  history: a.history,
  contact_unlocked: Boolean(a.contact),
  first_viewed_at: null,
});
// Interview and absence links. The scenario is the start of the token, before "_":
//   prop (3 proposed times, a deadline) | one (a single time) | resc (reschedule requested) | conf (confirmed, apology open)
//   late (confirmed, apology window closed) | cbc (cancelled by the company) | att (attended) | dead (unknown or expired, 410)
//   dlpass (choosing answers "deadline passed") | spass (choosing answers "time passed")
//   abs (absence open) | absd (already answered) | absc (window closed) | absrace (open when read, closed when sent) | absdead (410)
const DAY = 24 * 3600 * 1000;
const slotAt = (days, hour) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return { start: d.toISOString(), end: new Date(d.getTime() + 3600 * 1000).toISOString() };
};
const ilinks = new Map();
const ilink = (token, scn) => {
  if (!ilinks.has(token)) {
    const base = {
      job_title: 'مندوب مبيعات تجريبي',
      company_name: 'شركة تجريبية',
      location: 'شارع التحرير ١٢، الدقي، الجيزة',
      status: 'proposed',
      slots: [slotAt(2, 8), slotAt(3, 10), slotAt(4, 12)],
      scheduled: null,
      confirm_deadline: new Date(Date.now() + DAY).toISOString(),
      can_apologize: false,
      log: [],
    };
    const by = {
      one: { slots: [slotAt(2, 8)] },
      resc: { status: 'reschedule_requested' },
      conf: { status: 'confirmed', scheduled: slotAt(3, 10), can_apologize: true },
      late: { status: 'confirmed', scheduled: slotAt(0, 23), can_apologize: false },
      cbc: { status: 'cancelled_by_company' },
      att: { status: 'attended', scheduled: slotAt(-1, 10) },
    };
    ilinks.set(token, { ...base, ...(by[scn] ?? {}) });
  }
  return ilinks.get(token);
};
// What the API sends: the stored record without the test log.
const pub = (record) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'log'));
const alinks = new Map();
const alink = (token, scn) => {
  if (!alinks.has(token)) {
    alinks.set(token, {
      job_title: 'مندوب مبيعات تجريبي',
      company_name: 'شركة تجريبية',
      interview_start: slotAt(-1, 10).start,
      response_due_at: slotAt(2, 10).start,
      answered: scn === 'absd',
      open: scn !== 'absd' && scn !== 'absc',
      log: [],
    });
  }
  return alinks.get(token);
};
const myAppealList = {};
const profiles = {};
const settingsOf = {};
const offersOf = {};
const internshipsOf = {};
const myDocuments = {};
const cvOf = {};
const internOf = {};
const poolOf = {};
const poolConsent = new Set();
const trackOf = {};
const PROGRAM = {
  id: 'p1',
  slug: 'ai-content-1',
  title: 'دفعة صناع المحتوى التجريبية',
  category: 'content',
  starts_on: '2027-03-01',
  weeks: 8,
  max_companies: 5,
  max_interns: 12,
  shared_session: null,
};
const hireOf = {};
const employeesOf = {};
const linkOffers = {};
const companiesOf = {};
const adminLists = {};
// The admin review queue, one copy per admin so the two browser projects never share it.
const reviewQueues = {};
const reviewItem = (id, title, company_verification, flags) => ({
  id,
  title,
  description: 'وصف تجريبي للوظيفة.',
  city: 'القاهرة',
  employment_type: 'full_time',
  workplace: 'onsite',
  company_name: 'شركة تجريبية',
  company_verification,
  submitted_at: '2026-12-08T10:00:00.000Z',
  times_returned: 0,
  schedule: { work_days: [0, 1], start_time: '09:00', end_time: '17:00', weekly_hours: 40 },
  salary: { min: 8000, max: 10000, basis: 'net', show_in_ad: true },
  requirements: [{ kind: 'must', text: 'خبرة سنة' }],
  flags,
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
  if (path === '/v1/public/company-leads' && req.method === 'POST') {
    res.statusCode = 202;
    return res.end('{}');
  }
  if (/^\/v1\/public\/jobs\/[^/]+\/reports$/.test(path) && req.method === 'POST') {
    res.statusCode = 201;
    return res.end('{}');
  }
  if (/^\/v1\/me\/(data-access|data-export|deletion-request|appeals)$/.test(path)) {
    const phone = /^Bearer at-(\+\d+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!phone) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    if (path === '/v1/me/data-access')
      return res.end(JSON.stringify([{ at: '2026-12-08T10:00:00.000Z', company_name: 'شركة تجريبية', action: 'candidate.view' }]));
    if (path === '/v1/me/data-export') return res.end(JSON.stringify({ phone, synthetic: true }));
    if (path === '/v1/me/deletion-request') {
      res.statusCode = 202;
      return res.end(JSON.stringify({ id: 'd1', status: 'open', due_at: '2027-01-08T10:00:00.000Z' }));
    }
    const list = (myAppealList[phone] ??= []);
    if (req.method === 'POST') {
      const b = await readBody(req);
      list.push({
        id: `a0000000-0000-4000-8000-${String(list.length + 1).padStart(12, '0')}`,
        kind: b.kind,
        body: b.body,
        status: 'submitted',
        due_at: '2026-12-15T10:00:00.000Z',
        resolution_note: null,
        created_at: '2026-12-09T10:00:00.000Z',
      });
      res.statusCode = 201;
      return res.end(JSON.stringify(list.at(-1)));
    }
    return res.end(JSON.stringify(list));
  }
  if (
    /^\/v1\/me\/(profile|facts\/[^/]+|consents(\/[^/]+\/withdraw)?)$/.test(path) &&
    !(path === '/v1/me/consents' && req.method === 'POST')
  ) {
    const phone = /^Bearer at-(\+\d+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!phone) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const p = (profiles[phone] ??= {
      full_name: 'مرشح تجريبي',
      phone_e164: phone,
      city: null,
      area: null,
      email: null,
      job_search_status: null,
      needs_refresh: false,
      completeness_pct: 17,
      facts: [{ id: 'f1', fact_type: 'skill', value: { name: 'مبيعات' }, status: 'extracted', source_excerpt: null }],
      consents: [{ id: 'c1', purpose_label_ar: 'معالجة طلبات التقديم', granted_at: '2026-12-01T10:00:00.000Z', withdrawn_at: null }],
    });
    if (path === '/v1/me/consents') return res.end(JSON.stringify(p.consents));
    if (path.endsWith('/withdraw')) {
      p.consents[0].withdrawn_at = '2026-12-09T10:00:00.000Z';
      return res.end(JSON.stringify(p.consents[0]));
    }
    if (path.startsWith('/v1/me/facts/')) {
      const b = await readBody(req);
      if (b.action === 'delete') p.facts = [];
      else p.facts[0].status = 'candidate_confirmed';
      return res.end('{}');
    }
    if (req.method === 'PATCH') Object.assign(p, await readBody(req));
    return res.end(JSON.stringify(p));
  }
  if (path === '/v1/plans') return res.end(JSON.stringify([{ code: 'growth', name_ar: 'باقة النمو', price_egp: 0 }]));
  const offerLink = /^\/v1\/links\/offers\/([0-9a-f]{48})(\/respond)?$/.exec(path);
  if (offerLink) {
    // One link per browser project: "a..." and "b...", so they never answer each other's offer.
    const key = offerLink[1];
    if (!/^[ab]{48}$/.test(key)) return problem(res, 404, 'offer_link_invalid', 'اللينك ده انتهى أو مش صحيح.');
    const o = (linkOffers[key] ??= { status: 'sent' });
    if (offerLink[2]) {
      const b = await readBody(req);
      o.status = b.accept ? 'accepted' : 'declined';
      return res.end(JSON.stringify({ result: o.status, onboarding_link: null }));
    }
    return res.end(
      JSON.stringify({
        company_name: 'شركة تجريبية',
        title: 'مسؤول مبيعات تجريبي',
        start_date: '2027-02-01',
        salary_amount: 9000,
        salary_basis: 'net',
        commission_text: null,
        schedule_text: 'الأحد–الخميس',
        probation_months: 3,
        benefits_text: null,
        expires_at: '2027-01-20T10:00:00.000Z',
        status: o.status,
        notice_ar: 'خطاب العرض مش عقد عمل. العقد الرسمي بيتعمل مع الشركة.',
      }),
    );
  }
  if (/^\/v1\/employer\/(employees\/.+|onboarding-items\/.+|onboarding-template|probation-reviews\/.+)$/.test(path)) {
    const who = /^Bearer sat-(owner[23]?|viewer)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const st = (hireOf[who] ??= {
      template: [],
      items: [
        { id: 'i1', kind: 'task', title: 'تجهيز اللابتوب', assignee: 'company', sensitive: false, status: 'pending', reject_note: null },
      ],
      reviews: [30, 60, 90].map((d) => ({ id: `r${d}`, day_no: d, due_on: '2027-02-01', rating: null, note: null })),
      decision: null,
    });
    if (path === '/v1/employer/onboarding-template') {
      if (req.method === 'PUT') st.template = await readBody(req);
      return res.end(JSON.stringify(st.template));
    }
    const item = /^\/v1\/employer\/onboarding-items\/([^/]+)$/.exec(path)?.[1];
    if (item) {
      st.items.find((i) => i.id === item).status = (await readBody(req)).status;
      return res.end('{}');
    }
    const review = /^\/v1\/employer\/probation-reviews\/([^/]+)$/.exec(path)?.[1];
    if (review) {
      Object.assign(
        st.reviews.find((r) => r.id === review),
        await readBody(req),
      );
      return res.end('{}');
    }
    if (path.endsWith('/onboarding')) {
      if (req.method === 'POST') {
        const b = await readBody(req);
        st.items.push({ id: `i${st.items.length + 1}`, sensitive: false, status: 'pending', reject_note: null, ...b });
        res.statusCode = 201;
      }
      return res.end(JSON.stringify(st.items));
    }
    if (path.endsWith('/probation-decision')) {
      st.decision = { ...(await readBody(req)), decided_at: '2027-02-01T10:00:00.000Z' };
      res.statusCode = 201;
      return res.end(JSON.stringify(st.decision));
    }
    if (path.endsWith('/probation'))
      return res.end(JSON.stringify({ probation_months: 3, probation_end_date: '2027-03-31', reviews: st.reviews, decision: st.decision }));
    return res.end(
      JSON.stringify({
        id: path.split('/').pop(),
        full_name: 'سامي التجريبي',
        job_title: 'محاسب',
        source: 'external',
        status: 'onboarding',
        start_date: '2027-01-01',
        probation_day: 20,
        onboarding_progress: { done: 0, total: 1 },
        next_action: null,
        next_action_due: null,
        targets_text: 'قفل الحسابات قبل يوم 5',
      }),
    );
  }
  if (/^\/v1\/employer\/(applications\/[^/]+\/offers|offers\/.+|employees)$/.test(path)) {
    const who = /^Bearer sat-(owner[23]?|viewer)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    if (path === '/v1/employer/employees') {
      const people = (employeesOf[who] ??= []);
      if (req.method === 'POST') {
        const b = await readBody(req);
        people.push({
          id: `90000000-0000-4000-8000-00000000000${people.length + 1}`,
          full_name: b.full_name,
          job_title: b.job_title,
          source: 'external',
          status: 'probation',
          start_date: b.start_date,
          probation_day: 3,
          onboarding_progress: { done: 0, total: 0 },
          next_action: 'review_due_30',
          next_action_due: '2027-01-30',
        });
        res.statusCode = 201;
        return res.end(JSON.stringify(people.at(-1)));
      }
      const counts = {};
      for (const p of people) counts[p.status] = (counts[p.status] ?? 0) + 1;
      return res.end(JSON.stringify({ items: people, counts, next_cursor: null }));
    }
    const ofApp = /^\/v1\/employer\/applications\/([^/]+)\/offers$/.exec(path)?.[1];
    if (ofApp) {
      const key = `${who}:${ofApp}`;
      if (req.method === 'POST') {
        const b = await readBody(req);
        offersOf[key] = {
          ...b,
          id: `91000000-0000-4000-8000-${ofApp.slice(-12)}`,
          application_id: ofApp,
          status: 'draft',
          expires_at: null,
        };
        res.statusCode = 201;
        return res.end(JSON.stringify(offersOf[key]));
      }
      return res.end(JSON.stringify(offersOf[key] ? [offersOf[key]] : []));
    }
    const act = /^\/v1\/employer\/offers\/([^/]+)(\/send|\/withdraw)?$/.exec(path);
    const offer = Object.values(offersOf).find((o) => o.id === act?.[1]);
    if (!offer) return problem(res, 404, 'offer_not_found', 'مش موجود.');
    if (act[2] === '/send') {
      Object.assign(offer, { status: 'sent', expires_at: '2027-01-20T10:00:00.000Z' });
      return res.end(JSON.stringify({ ...offer, sms: 'sent' }));
    }
    if (act[2] === '/withdraw') {
      offer.status = 'withdrawn';
      res.statusCode = 204;
      return res.end();
    }
    Object.assign(offer, await readBody(req));
    return res.end(JSON.stringify(offer));
  }
  if (path === '/v1/me/cv') {
    const phone = /^Bearer at-(\+\d+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!phone) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    if (req.method === 'POST') {
      req.resume();
      cvOf[phone] = true;
      res.statusCode = 201;
    } else if (req.method === 'DELETE') {
      delete cvOf[phone];
      res.statusCode = 204;
      return res.end();
    }
    return res.end(
      JSON.stringify(cvOf[phone] ? { has_cv: true, size_bytes: 8, uploaded_at: '2026-12-12T10:00:00.000Z' } : { has_cv: false }),
    );
  }
  if (/^\/v1\/me\/onboarding(\/[^/]+\/upload)?$/.test(path)) {
    const phone = /^Bearer at-(\+\d+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!phone) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const item = (myDocuments[phone] ??= {
      id: '96000000-0000-4000-8000-000000000001',
      company_name: 'شركة تجريبية',
      title: 'صورة البطاقة',
      kind: 'document',
      status: 'pending',
      reject_note: null,
    });
    if (req.method === 'POST') {
      req.resume();
      item.status = 'uploaded';
      return res.end(JSON.stringify(item));
    }
    return res.end(JSON.stringify([item]));
  }
  if (path === '/v1/public/internship-programs') return res.end(JSON.stringify([PROGRAM]));
  if (path === '/v1/public/internships')
    return res.end(
      JSON.stringify([
        {
          id: 'n1',
          program_slug: PROGRAM.slug,
          program_title: PROGRAM.title,
          title: 'متدرب محتوى',
          company_name: 'شركة تجريبية',
          workplace: 'hybrid',
          city: null,
          hours_per_week: 25,
          starts_on: PROGRAM.starts_on,
          weeks: 8,
          stipend_monthly: 4000,
          stipend_total: 7466,
          seats_left: 2,
        },
      ]),
    );
  if (/^\/v1\/me\/(internship-applications|placements|stipends\/.+|placements\/.+)(\/.*)?$/.test(path)) {
    const phone = /^Bearer at-(\+\d+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!phone) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const st = (internOf[phone] ??= {
      applications: [],
      placement: {
        id: 'pl1',
        status: 'pending_terms',
        starts_on: '2027-03-01',
        ends_on: '2027-04-25',
        stipend_monthly: 4000,
        stipends: [{ id: 's1', period_no: 1, amount: 4000, due_on: '2027-03-30', status: 'marked_paid' }],
        mentor_reviews: [],
        deliverables: [],
      },
    });
    if (path === '/v1/me/internship-applications') {
      if (req.method === 'POST') {
        await readBody(req);
        st.applications.push({ id: 'a1', internship_id: 'n1', status: 'submitted', created_at: '2026-12-09T10:00:00.000Z' });
        res.statusCode = 201;
        return res.end(JSON.stringify(st.applications.at(-1)));
      }
      return res.end(JSON.stringify(st.applications));
    }
    if (path.endsWith('/accept-terms')) st.placement.status = 'active';
    else if (path.endsWith('/confirm')) st.placement.stipends[0].status = 'confirmed';
    else if (path.endsWith('/deliverables')) {
      const b = await readBody(req);
      st.placement.deliverables.push({ id: 'd1', title: b.title, link: b.link, accepted: null, mentor_feedback: null });
      res.statusCode = 201;
    }
    return res.end(JSON.stringify(path === '/v1/me/placements' ? [st.placement] : st.placement));
  }
  if (
    /^\/v1\/employer\/(placements(\/.+)?|stipends\/.+|deliverables\/.+|mentor-reviews\/.+|internships\/[^/]+\/applications|internship-applications\/.+)$/.test(
      path,
    )
  ) {
    const who = /^Bearer sat-(owner[23]?|viewer)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const st = (trackOf[who] ??= {
      applicant: {
        id: 'ap1',
        internship_id: 'n1',
        status: 'submitted',
        motivation: 'بحب المحتوى',
        entry_task_answer: 'تلات أفكار',
        created_at: '2026-12-09T10:00:00.000Z',
      },
      placement: {
        id: 'pl1',
        internship_id: 'n1',
        title: 'متدرب محتوى',
        status: 'active',
        starts_on: '2027-03-01',
        ends_on: '2027-04-25',
        stipend_monthly: 4000,
        stipends: [{ id: 's1', period_no: 1, amount: 4000, due_on: '2027-03-30', status: 'due' }],
        mentor_reviews: [],
        deliverables: [{ id: 'd1', title: 'خطة المحتوى', link: 'https://example.test/plan', accepted: null, mentor_feedback: null }],
      },
    });
    if (path.endsWith('/applications')) return res.end(JSON.stringify([st.applicant]));
    if (path.endsWith('/decision')) st.applicant.status = (await readBody(req)).decision === 'accept' ? 'accepted' : 'rejected';
    if (path.endsWith('/mark-paid')) st.placement.stipends[0].status = 'marked_paid';
    if (path.endsWith('/review')) Object.assign(st.placement.deliverables[0], { accepted: (await readBody(req)).accepted });
    return res.end(JSON.stringify(path === '/v1/employer/placements' ? [st.placement] : {}));
  }
  if (/^\/v1\/employer\/(internships(\/.+)?|mentors|internship-programs)$/.test(path)) {
    const who = /^Bearer sat-(owner[23]?|viewer)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const mine = (internshipsOf[who] ??= []);
    if (path === '/v1/employer/mentors') return res.end(JSON.stringify([{ id: 'm1', full_name: 'مدرب تجريبي' }]));
    if (path === '/v1/employer/internship-programs') return res.end(JSON.stringify([PROGRAM]));
    if (path === '/v1/employer/internships') {
      if (req.method === 'POST') {
        const b = await readBody(req);
        mine.push({ ...b, id: `n${mine.length + 1}`, status: 'draft' });
        res.statusCode = 201;
        return res.end(JSON.stringify(mine.at(-1)));
      }
      return res.end(JSON.stringify(mine));
    }
    if (path.endsWith('/publish')) mine.at(-1).status = 'published';
    return res.end('{}');
  }
  const mineOffer = /^\/v1\/me\/applications\/([^/]+)\/talent-pool$/.exec(path);
  if (mineOffer) {
    const phone = /^Bearer at-(\+\d+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!phone) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const key = `${phone}:${mineOffer[1]}`;
    if (req.method === 'POST') {
      poolConsent.add(key);
      res.statusCode = 204;
      return res.end();
    }
    return res.end(JSON.stringify({ granted: poolConsent.has(key), text_version: 'draft-1', body_ar: 'نص موافقة بنك المواهب التجريبي.' }));
  }
  if (/^\/v1\/company\/(talent-pool(\/[^/]+)?|applications\/[^/]+\/talent-pool)$/.test(path)) {
    const who = /^Bearer sat-(owner[23]?|viewer)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const pool = (poolOf[who] ??= [
      {
        id: 'tp1',
        candidate_name: 'منى التجريبية',
        city: 'القاهرة',
        folder: null,
        rating: null,
        last_job: 'مسؤول مبيعات',
        last_status: 'shortlisted',
        last_applied_at: '2026-12-01T10:00:00.000Z',
        added_at: '2026-12-02T10:00:00.000Z',
        needs_update: false,
      },
    ]);
    if (path.includes('/applications/')) return problem(res, 409, 'talent_pool_consent_missing', 'لسه ما وافقش.');
    if (req.method === 'PATCH') Object.assign(pool[0], await readBody(req));
    if (req.method === 'DELETE') {
      pool.length = 0;
      res.statusCode = 204;
      return res.end();
    }
    if (path !== '/v1/company/talent-pool') return res.end(JSON.stringify({ id: 'tp1' }));
    const q = url.searchParams.get('q');
    const items = pool.filter((e) => !q || e.candidate_name.includes(q));
    const folders = pool.filter((e) => e.folder).map((e) => ({ name: e.folder, count: 1 }));
    return res.end(JSON.stringify({ items, folders }));
  }
  if (path === '/v1/auth/refresh') {
    const b = await readBody(req);
    const who = /^srt-(owner[23]?|viewer)-/.exec(b.refresh_token ?? '')?.[1];
    if (who) return res.end(JSON.stringify({ access_token: `sat-${who}`, refresh_token: `srt-${who}-${Date.now()}000`, expires_in: 900 }));
    const phone = /^rt-(\+\d+)-/.exec(b.refresh_token ?? '')?.[1];
    if (!phone) return problem(res, 401, 'invalid_refresh_token', 'سجّل دخول تاني.');
    return res.end(JSON.stringify({ access_token: `at-${phone}`, refresh_token: `rt-${phone}-${Date.now()}000`, expires_in: 900 }));
  }
  if (path.startsWith('/v1/admin/')) {
    const who = /^Bearer aat-(admin2?)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return problem(res, 403, 'forbidden', 'مالكش صلاحية.');
    const queue = (reviewQueues[who] ??= [
      reviewItem('50000000-0000-4000-8000-000000000001', 'محاسب تجريبي', 'verified', []),
      reviewItem('50000000-0000-4000-8000-000000000002', 'سواق تجريبي', 'not_submitted', [
        'company_not_verified',
        'no_working_hours_times',
      ]),
    ]);
    if (path === '/v1/admin/jobs/review-queue') return res.end(JSON.stringify(queue));
    const m = /^\/v1\/admin\/jobs\/([^/]+)\/review$/.exec(path);
    if (m) {
      const b = await readBody(req);
      const j = queue.find((x) => x.id === m[1]);
      if (!j) return problem(res, 409, 'job_not_pending_review', 'مش في المراجعة.');
      if (b.decision === 'return_to_company' && !b.reason_code) return problem(res, 400, 'reason_required', 'السبب مطلوب.');
      if (b.decision === 'publish' && j.company_verification !== 'verified')
        return problem(res, 403, 'company_not_verified', 'الشركة لسه مش موثّقة.');
      queue.splice(queue.indexOf(j), 1);
      return res.end(JSON.stringify({ id: j.id, status: b.decision === 'publish' ? 'published' : 'draft' }));
    }
    const lists = (adminLists[who] ??= {
      reports: [
        {
          id: '80000000-0000-4000-8000-000000000001',
          target_kind: 'job',
          reason_code: 'money_request',
          status: 'open',
          priority: 1,
          company_id: null,
          job_id: '40000000-0000-4000-8000-000000000001',
          body: 'طلبوا فلوس قبل المقابلة',
          created_at: '2026-12-08T10:00:00.000Z',
          overdue: false,
        },
      ],
      appeals: [
        {
          id: '81000000-0000-4000-8000-000000000001',
          kind: 'human_review',
          body: 'عايز حد يبص على طلبي تاني',
          status: 'submitted',
          due_at: '2026-12-15T10:00:00.000Z',
          overdue: false,
        },
      ],
      'deletion-requests': [
        {
          id: '82000000-0000-4000-8000-000000000001',
          candidate_id: '83000000-0000-4000-8000-000000000001',
          status: 'open',
          due_at: '2027-01-08T10:00:00.000Z',
          overdue: false,
        },
      ],
    });
    const listed = /^\/v1\/admin\/(reports|appeals|deletion-requests)$/.exec(path)?.[1];
    if (listed) return res.end(JSON.stringify(lists[listed]));
    const done = /^\/v1\/admin\/(reports|appeals|deletion-requests)\/([^/]+)\/(decision|resolve|execute)$/.exec(path);
    if (done) {
      lists[done[1]] = lists[done[1]].filter((x) => x.id !== done[2]);
      return res.end('{}');
    }
    const settings = (settingsOf[who] ??= { weekly_application_limit: 10, open_internships_enabled: false });
    if (path === '/v1/admin/settings') {
      if (req.method === 'PATCH') {
        const b = await readBody(req);
        if (b.weekly_application_limit > 100000) return problem(res, 422, 'setting_out_of_range', 'برة الحدود.');
        Object.assign(settings, b);
      }
      return res.end(JSON.stringify(settings));
    }
    if (path === '/v1/admin/audit-log')
      return res.end(
        JSON.stringify([
          {
            id: '9',
            at: '2026-12-08T10:00:00.000Z',
            actor_kind: 'admin',
            actor_name: 'مشرف تجريبي',
            action: 'setting.update',
            entity_type: 'platform_setting',
            reason: null,
          },
        ]),
      );
    if (path === '/v1/admin/job-runs')
      return res.end(JSON.stringify([{ id: '1', task: 'expire_jobs', started_at: '2026-12-08T10:00:00.000Z', ok: true, error: null }]));
    if (path === '/v1/admin/company-leads')
      return res.end(
        JSON.stringify([
          {
            id: '60000000-0000-4000-8000-000000000001',
            company_name: 'مصنع تجريبي',
            contact_name: 'هالة التجريبية',
            phone: '+201000000001',
            email: 'lead@example.test',
            need: 'محتاجين مندوبين',
            status: 'new',
            created_at: '2026-12-08T10:00:00.000Z',
          },
        ]),
      );
    const companies = (companiesOf[who] ??= [
      {
        id: '71000000-0000-4000-8000-000000000001',
        name: 'شركة مستنية توثيق',
        status: 'pending_verification',
        verification: 'pending',
        owner_staff_id: '71000000-0000-4000-8000-000000000002',
        owner_name: 'صاحب تجريبي',
        owner_email: 'boss@example.test',
        plan_code: null,
        subscription_status: null,
        current_period_end: null,
        called: false,
      },
    ]);
    if (path === '/v1/admin/companies' && req.method === 'GET') return res.end(JSON.stringify(companies));
    if (/^\/v1\/admin\/staff\/[^/]+\/setup-link$/.test(path)) {
      res.statusCode = 201;
      return res.end(
        JSON.stringify({
          setup_link: `https://web.example.test/staff/setup/${'b'.repeat(43)}`,
          setup_link_expires_at: '2026-12-13T10:00:00.000Z',
        }),
      );
    }
    if (/^\/v1\/admin\/companies\/[^/]+\/documents$/.test(path))
      return res.end(
        JSON.stringify([
          { id: '72000000-0000-4000-8000-000000000001', doc_type: 'tax_card', status: 'pending', created_at: '2026-12-08T10:00:00.000Z' },
        ]),
      );
    if (/^\/v1\/admin\/company-documents\/[^/]+\/open$/.test(path)) {
      res.setHeader('content-type', 'application/pdf');
      res.setHeader('content-disposition', 'attachment; filename="tax_card.pdf"');
      return res.end('%PDF-1.4 synthetic');
    }
    const act =
      /^\/v1\/admin\/companies\/([^/]+)\/(subscription\/trial|subscription\/payments|verification-calls|verification-decision)$/.exec(path);
    if (act) {
      const b = await readBody(req);
      const company = companies.find((x) => x.id === act[1]);
      if (act[2] === 'verification-calls') company.called = b.result === 'passed';
      else if (act[2] === 'verification-decision') {
        if (b.decision === 'verified' && !company.called) return problem(res, 422, 'phone_call_required', 'مكالمة الأول.');
        company.verification = b.decision;
      } else {
        company.plan_code = b.plan;
        company.subscription_status = act[2] === 'subscription/trial' ? 'trial' : 'active';
        company.current_period_end = '2027-01-08T10:00:00.000Z';
      }
      return res.end('{}');
    }
    if (path === '/v1/admin/companies' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.owner_email === 'taken@example.test') return problem(res, 409, 'email_taken', 'الإيميل ده مستخدم لحساب تاني.');
      res.statusCode = 201;
      return res.end(
        JSON.stringify({
          company_id: '70000000-0000-4000-8000-000000000001',
          owner_staff_id: '70000000-0000-4000-8000-000000000002',
          // The lead id comes back in the link only so a test can see it was sent.
          setup_link: `https://web.example.test/staff/setup/${'a'.repeat(43)}${b.lead_id ? `#lead=${b.lead_id}` : ''}`,
          setup_link_expires_at: '2026-12-13T10:00:00.000Z',
        }),
      );
    }
    return problem(res, 404, 'not_found', 'مش موجود.');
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
  // Test-only: what the stand-in received for a link token (GET /__test/links/{token}), so a test can prove what the page sent.
  const tl = /^\/__test\/links\/([A-Za-z0-9_-]{43})$/.exec(path);
  if (tl) return res.end(JSON.stringify({ interview: ilinks.get(tl[1])?.log ?? [], absence: alinks.get(tl[1])?.log ?? [] }));
  // ---- the candidate's SMS links (no sign-in; the token is the credential). The scenario is the part of the token before "_",
  // so each test makes its own token (e2e/links.spec.ts) and parallel tests never share state. See the table above ILINKS.
  const lm = /^\/v1\/links\/(interviews|absences)\/([A-Za-z0-9_-]{43})(\/actions|\/response)?$/.exec(path);
  if (lm) {
    const [, kind, token, tail] = lm;
    const scn = token.split('_')[0];
    if (scn === 'dead' || scn === 'absdead') return problem(res, 410, 'link_invalid', 'اللينك ده انتهى أو مش صحيح.');
    if (scn === 'boom') return problem(res, 500, 'internal_error', 'خطأ');
    if (kind === 'interviews') {
      const iv = ilink(token, scn);
      if (!tail && req.method === 'GET') return res.end(JSON.stringify(pub(iv)));
      if (tail === '/actions' && req.method === 'POST') {
        const b = await readBody(req);
        if (b.action === 'choose_slot') {
          if (!['proposed', 'reschedule_requested'].includes(iv.status))
            return problem(res, 409, 'interview_not_open', 'المقابلة دي مابقتش مفتوحة للتعديل.');
          if (scn === 'dlpass') return problem(res, 409, 'confirm_deadline_passed', 'آخر ميعاد للتأكيد عدّى.');
          if (scn === 'spass') return problem(res, 409, 'slot_passed', 'الميعاد ده عدّى. اختار ميعاد تاني.');
          if (!Number.isInteger(b.slot_index) || b.slot_index < 0 || b.slot_index >= iv.slots.length)
            return problem(res, 400, 'invalid_slot', 'اختار ميعاد من المواعيد المعروضة.');
          iv.status = 'confirmed';
          iv.scheduled = iv.slots[b.slot_index];
          iv.can_apologize = true;
          iv.log.push({ action: 'choose_slot', slot_index: b.slot_index });
        } else if (b.action === 'request_reschedule') {
          if (iv.status !== 'proposed') return problem(res, 409, 'interview_not_open', 'المقابلة دي مابقتش مفتوحة للتعديل.');
          iv.status = 'reschedule_requested';
          iv.log.push({ action: 'request_reschedule', suggested_time: b.suggested_time ?? null });
        } else if (b.action === 'cancel') {
          if (iv.status === 'confirmed' && !iv.can_apologize)
            return problem(res, 409, 'apology_window_closed', 'الاعتذار من اللينك متاح لحد ساعتين قبل المقابلة. كلّم الشركة مباشرة.');
          if (!['proposed', 'reschedule_requested', 'confirmed'].includes(iv.status))
            return problem(res, 409, 'interview_not_open', 'المقابلة دي مابقتش مفتوحة للتعديل.');
          iv.status = 'cancelled_by_candidate';
          iv.log.push({ action: 'cancel', reason: b.reason ?? null });
        } else return problem(res, 400, 'invalid_action', 'الطلب مش صح.');
        return res.end(JSON.stringify(pub(iv)));
      }
    } else {
      const ab = alink(token, scn);
      if (!tail && req.method === 'GET') return res.end(JSON.stringify(pub(ab)));
      if (tail === '/response' && req.method === 'POST') {
        const b = await readBody(req);
        if (!['attended', 'company_changed', 'emergency', 'other'].includes(b.response))
          return problem(res, 400, 'invalid_response', 'اختار رد من القايمة.');
        if (ab.answered) return problem(res, 409, 'already_answered', 'إنت رديت قبل كده.');
        if (!ab.open || scn === 'absrace') return problem(res, 409, 'response_window_closed', 'مهلة الرد خلصت.');
        ab.answered = true;
        ab.open = false;
        ab.log.push({ response: b.response, note: b.note ?? null });
        return res.end(JSON.stringify(pub(ab)));
      }
    }
  }
  // ---- company side. Staff: owner@example.test / Passw0rd! (full rights), viewer@example.test (department manager: reads only).
  if (path === '/v1/auth/staff/password-setup') {
    const b = await readBody(req);
    // One good link and any other one is used up, as the API answers it.
    if (b.token !== 'a'.repeat(43))
      return problem(res, 410, 'setup_link_invalid', 'اللينك ده مش شغال أو انتهى. اطلب لينك جديد من مسؤول المنصة.');
    if (String(b.password ?? '').length < 10) return problem(res, 400, 'invalid_input', 'البيانات المبعوتة مش صح.');
    res.statusCode = 204;
    return res.end();
  }
  if (path === '/v1/auth/staff/login') {
    const b = await readBody(req);
    const admin = { 'admin@example.test': 'admin', 'admin2@example.test': 'admin2' }[b.email];
    if (admin) {
      if (b.password !== 'Passw0rd!' || b.totp !== '123456') return problem(res, 401, 'invalid_credentials', 'غلط.');
      return res.end(JSON.stringify({ access_token: `aat-${admin}`, refresh_token: `art-${admin}-0000000000000000`, expires_in: 900 }));
    }
    const who = {
      'owner@example.test': 'owner',
      'owner2@example.test': 'owner2',
      'owner3@example.test': 'owner3',
      'viewer@example.test': 'viewer',
    }[b.email];
    if (!who || b.password !== 'Passw0rd!') return problem(res, 401, 'invalid_credentials', 'غلط.');
    return res.end(JSON.stringify({ access_token: `sat-${who}`, refresh_token: `srt-${who}-0000000000000000`, expires_in: 900 }));
  }
  if (path.startsWith('/v1/employer/')) {
    const who = /^Bearer sat-(owner[23]?|viewer)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const st = acct(who);
    if (path === '/v1/employer/job-hide-events') return res.end(JSON.stringify(st.hides));
    const hr = /^\/v1\/employer\/job-hide-events\/([^/]+)\/response$/.exec(path);
    if (hr) {
      const h = st.hides.find((x) => x.id === hr[1]);
      if (!h) return problem(res, 404, 'not_found', 'مش موجود.');
      h.company_response = (await readBody(req)).response;
      res.statusCode = 204;
      return res.end();
    }
    if (who === 'viewer') return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
    if (path === '/v1/employer/subscription') return res.end(JSON.stringify(st.sub));
    if (path === '/v1/employer/subscription/cancel') {
      st.sub.cancelled_at = '2026-12-09T10:00:00.000Z';
      res.statusCode = 204;
      return res.end();
    }
    if (path === '/v1/employer/verification' && req.method === 'GET') return res.end(JSON.stringify(st.ver));
    if (path === '/v1/employer/verification/documents') {
      let raw = '';
      for await (const chunk of req) raw += chunk.toString('latin1');
      if (!raw.includes('%PDF-')) return problem(res, 422, 'file_type_not_allowed', 'الملف لازم يكون PDF أو صورة JPG أو PNG.');
      const doc_type = /name="doc_type"\r\n\r\n([a-z_]+)/.exec(raw)?.[1];
      st.ver.documents.push({ doc_type, status: 'pending', reason_code: null, note: null, uploaded_at: '2026-12-09T10:00:00.000Z' });
      res.statusCode = 201;
      return res.end('{"id":"f2"}');
    }
    if (path === '/v1/employer/verification') {
      if (st.ver.documents.length === 0) return problem(res, 409, 'documents_incomplete', 'ارفع المستندات.');
      st.ver.verification = 'pending';
      res.statusCode = 204;
      return res.end();
    }
  }
  if (path.startsWith('/v1/company/')) {
    const who = /^Bearer sat-(owner[23]?|viewer)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return problem(res, 401, 'unauthorized', 'سجّل دخول الأول.');
    const write = who !== 'viewer';
    if (path === '/v1/company/dashboard') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      return res.end(
        JSON.stringify({
          time_to_qualified_shortlist_days: 4.5,
          baseline_time_to_shortlist_days: 14,
          hr_hours_saved: null,
          interview_attendance_pct: 80,
          retention_90d: null,
          action_items: [{ kind: 'new_applications', count: 3, link: '/company/applications?status=submitted' }],
        }),
      );
    }
    if (/^\/v1\/company\/team\/[^/]+\/setup-link$/.test(path) && req.method === 'POST') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      res.statusCode = 201;
      return res.end(JSON.stringify({ setup_link: `https://web.example.test/staff/setup/${'d'.repeat(43)}` }));
    }
    if (path === '/v1/company/team') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const st = acct(who);
      if (req.method === 'GET') return res.end(JSON.stringify(st.team));
      const b = await readBody(req);
      if (b.email === 'taken@example.test') return problem(res, 409, 'email_taken', 'مستخدم.');
      if (st.team.length >= 3) return problem(res, 409, 'team_limit', 'وصلت للحد.');
      st.team.push({
        id: `82000000-0000-4000-8000-0000000000${10 + st.team.length}`,
        name: b.email,
        email: b.email,
        role: b.role,
        status: 'invited',
      });
      res.statusCode = 201;
      return res.end(JSON.stringify({ id: st.team.at(-1).id, setup_link: `https://web.example.test/staff/setup/${'c'.repeat(43)}` }));
    }
    if (path === '/v1/company/hire-results') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const items = acct(who).hires;
      const counts = {};
      for (const h of items) counts[h.result] = (counts[h.result] ?? 0) + 1;
      return res.end(JSON.stringify({ items, counts }));
    }
    const ho = /^\/v1\/company\/hire-outcomes\/([^/]+)$/.exec(path);
    if (ho && req.method === 'PUT') {
      const h = acct(who).hires.find((x) => x.decision_id === ho[1]);
      if (!h) return problem(res, 404, 'not_found', 'مش موجود.');
      const b = await readBody(req);
      h.result = b.still_employed ? (b.met_targets === 'yes' ? 'retained_successful' : 'retained_not_successful') : 'not_retained';
      h.sent = b;
      return res.end(JSON.stringify({ ok: true }));
    }
    if (path === '/v1/company/appeals') return res.end(JSON.stringify(acct(who).appeals));
    const ap = /^\/v1\/company\/appeals\/([^/]+)\/resolve$/.exec(path);
    if (ap) {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const a = acct(who).appeals.find((x) => x.id === ap[1]);
      if (!a) return problem(res, 404, 'not_found', 'مش موجود.');
      const b = await readBody(req);
      a.status = b.decision;
      a.resolution_note = b.resolution_note;
      return res.end(JSON.stringify(a));
    }
    if (path === '/v1/company/audit-log') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      if (url.searchParams.get('cursor')) return res.end('[]');
      return res.end(
        JSON.stringify([
          {
            id: '9',
            at: '2026-12-09T10:00:00.000Z',
            actor_kind: 'staff',
            actor_name: 'سمر',
            action: 'contact.unlock',
            entity_type: 'candidate',
            reason: null,
          },
          {
            id: '8',
            at: '2026-12-08T10:00:00.000Z',
            actor_kind: 'admin',
            actor_name: 'Platform team',
            action: 'admin.suspend_company',
            entity_type: 'company',
            reason: null,
          },
          {
            id: '7',
            at: '2026-12-07T10:00:00.000Z',
            actor_kind: 'system',
            actor_name: 'System',
            action: 'something.new',
            entity_type: 'job',
            reason: null,
          },
        ]),
      );
    }
    if (path === '/v1/company/jobs' && req.method === 'POST') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const b = await readBody(req);
      if (!b.title) return problem(res, 400, 'invalid_input', 'البيانات المبعوتة مش صح.');
      if (b.title === 'تجاوز الحد') return problem(res, 409, 'plan_open_jobs_limit', 'وصلت للحد الأقصى للوظايف المفتوحة في باقتك.');
      const id = `40000000-0000-4000-8000-0000000001${String(++jobSeq).padStart(2, '0')}`;
      CJOBS[id] = { ...cjob(id, b.title, 'draft', { counts: {} }), ...b, id, slug: `c-${id.slice(-3)}`, status: 'draft' };
      res.statusCode = 201;
      return res.end(JSON.stringify(CJOBS[id]));
    }
    if (path === '/v1/company/jobs') {
      const st = url.searchParams.get('status');
      if (st === 'boom') return problem(res, 500, 'internal_error', 'خطأ');
      const list = Object.values(CJOBS).filter((j) => !st || j.status === st);
      return res.end(JSON.stringify(list));
    }
    const cj = /^\/v1\/company\/jobs\/([^/]+)(\/[a-z-]+)?$/.exec(path);
    if (cj) {
      const j = CJOBS[cj[1]];
      if (!j) return problem(res, 404, 'not_found', 'مش موجود.');
      if (!cj[2] && req.method === 'PATCH') {
        if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
        const b = await readBody(req);
        if (!b.title) return problem(res, 400, 'invalid_input', 'البيانات المبعوتة مش صح.');
        if (j.status === 'closed') return problem(res, 409, 'job_not_editable', 'الوظيفة دي مينفعش تتعدل في حالتها دي.');
        Object.assign(j, b, { id: j.id, slug: j.slug, status: j.status === 'published' ? 'pending_review' : j.status });
        return res.end(JSON.stringify(j));
      }
      if (!cj[2]) return res.end(JSON.stringify(j));
      if (cj[2] === '/applications') {
        if (j.id === CJ_EMPTY || j.id === CJ_EMPTY2) return res.end(JSON.stringify({ items: [], next_cursor: null }));
        if (url.searchParams.get('cursor'))
          return res.end(JSON.stringify({ items: [row('c0000000-0000-4000-8000-000000000009', 'منى س.')], next_cursor: null }));
        return res.end(JSON.stringify({ items: [...CAPPS.values()].map(rowOf), next_cursor: 'p2' }));
      }
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      if (cj[2] === '/submit-for-review') {
        if (j.status !== 'draft') return problem(res, 409, 'job_state_invalid', 'مش مسموح.');
        j.status = 'pending_review';
        return res.end('{}');
      }
      if (cj[2] === '/close') {
        j.status = 'closed';
        return res.end('{}');
      }
    }
    if (path === '/v1/company/applications/bulk-stage' && req.method === 'POST') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const b = await readBody(req);
      if (b.to_status === 'rejected' && !b.reason_code) return problem(res, 400, 'reason_required', 'السبب مطلوب.');
      const undo = '50000000-0000-4000-8000-' + String(++undoSeq).padStart(12, '0');
      const prev = [];
      const results = (b.application_ids ?? []).map((id) => {
        const a = CAPPS.get(id);
        const ok = a && ['submitted', 'under_review', 'shortlisted'].includes(a.status) && a.status !== b.to_status;
        if (!ok) return { application_id: id, outcome: 'refused', reason: a ? 'stage_change_not_allowed' : 'application_not_found' };
        prev.push([a, a.status]);
        a.status = b.to_status;
        return { application_id: id, outcome: 'moved', reason: null };
      });
      UNDO.set(undo, prev);
      return res.end(
        JSON.stringify({
          undo_token: undo,
          to_status: b.to_status,
          moved: prev.length,
          undo_expires_at: '2026-12-09T10:00:30.000Z',
          results,
        }),
      );
    }
    const ub = /^\/v1\/company\/applications\/bulk-stage\/([^/]+)\/undo$/.exec(path);
    if (ub) {
      const prev = UNDO.get(ub[1]);
      if (!prev) return problem(res, 409, 'undo_expired', 'التراجع مش متاح.');
      UNDO.delete(ub[1]);
      for (const [a, st] of prev) a.status = st;
      return res.end(
        JSON.stringify({
          undo_token: ub[1],
          restored: prev.length,
          results: prev.map(([a]) => ({ application_id: a.id, outcome: 'restored' })),
        }),
      );
    }
    const sl = /^\/v1\/company\/jobs\/([^/]+)\/shortlist$/.exec(path);
    if (sl)
      return res.end(
        JSON.stringify(
          [...CAPPS.values()].filter((a) => a.status === 'shortlisted').map((a) => ({ ...rowOf(a), checks: detailOf(a).checks })),
        ),
      );
    const ct = /^\/v1\/company\/applications\/([^/]+)\/contact$/.exec(path);
    if (ct && req.method === 'POST') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const a = CAPPS.get(ct[1]);
      if (!a) return problem(res, 404, 'not_found', 'مش موجود.');
      if (!['shortlisted', 'interview_scheduled', 'offer', 'hired'].includes(a.status))
        return problem(res, 409, 'contact_locked', 'مقفول.');
      a.contact = true;
      return res.end(JSON.stringify({ phone_e164: '+201012345678', email: 'cand@example.test' }));
    }
    if (path === '/v1/company/rejection-reasons')
      return res.end(
        JSON.stringify([
          { code: 'stronger_candidates', label_ar: 'مرشحين أقوى' },
          { code: 'other', label_ar: 'أخرى' },
        ]),
      );
    const ci = /^\/v1\/company\/applications\/([^/]+)\/interviews$/.exec(path);
    if (ci) {
      const a = CAPPS.get(ci[1]);
      if (!a) return problem(res, 404, 'not_found', 'مش موجود.');
      const list = IVS.get(a.id) ?? [];
      if (req.method === 'GET') return res.end(JSON.stringify(list));
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const b = await readBody(req);
      if (list.some((i) => ['proposed', 'confirmed', 'reschedule_requested'].includes(i.status)))
        return problem(res, 409, 'interview_already_active', 'فيه مقابلة مفتوحة.');
      const iv = {
        id: `60000000-0000-4000-8000-${String(100 + ++ivSeq).padStart(12, '0')}`,
        status: 'proposed',
        location: b.location,
        slots: b.slots,
        scheduled: null,
        confirm_deadline: null,
        link_expires_at: '2027-01-01T00:00:00.000Z',
      };
      IVS.set(a.id, [iv, ...list]);
      res.statusCode = 201;
      return res.end(
        JSON.stringify({
          interview_id: iv.id,
          status: 'proposed',
          link_expires_at: iv.link_expires_at,
          sms: b.location === 'فشل' ? 'failed' : 'sent',
        }),
      );
    }
    const ic = /^\/v1\/company\/interviews\/([^/]+)\/(cancel|attendance)$/.exec(path);
    if (ic) {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const iv = [...IVS.values()].flat().find((i) => i.id === ic[1]);
      if (!iv) return problem(res, 404, 'not_found', 'مش موجود.');
      const b = await readBody(req);
      if (ic[2] === 'cancel') {
        if (!['proposed', 'confirmed', 'reschedule_requested'].includes(iv.status))
          return problem(res, 409, 'interview_not_open', 'مقفولة.');
        iv.status = 'cancelled_by_company';
        return res.end(JSON.stringify({ interview_id: iv.id, status: iv.status, sms: 'not_needed' }));
      }
      if (iv.status !== 'confirmed') return problem(res, 422, 'interview_not_confirmed', 'المرشح لسه ماأكدش.');
      iv.status = b.attended ? 'attended' : 'no_show';
      return res.end(JSON.stringify({ interview_id: iv.id, status: iv.status, response_due_at: null, sms: 'not_needed' }));
    }
    const cd = /^\/v1\/company\/applications\/([^/]+)\/decision$/.exec(path);
    if (cd && req.method === 'POST') {
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const a = CAPPS.get(cd[1]);
      if (!a) return problem(res, 404, 'not_found', 'مش موجود.');
      const b = await readBody(req);
      if (!['shortlisted', 'interview_scheduled', 'offer'].includes(a.status))
        return problem(res, 422, 'decision_not_allowed', 'بعد القايمة المختصرة.');
      if (b.decision === 'hired' && !b.start_date) return problem(res, 422, 'start_date_required', 'التاريخ مطلوب.');
      if (b.decision === 'rejected' && !b.reason_code) return problem(res, 400, 'reason_required', 'السبب مطلوب.');
      a.status = b.decision;
      return res.end(
        JSON.stringify({
          decision_id: '70000000-0000-4000-8000-000000000001',
          application_id: a.id,
          status: a.status,
          outcome_check_due: '2027-03-20',
        }),
      );
    }
    const ca = /^\/v1\/company\/applications\/([^/]+)(\/stage)?$/.exec(path);
    if (ca) {
      const a = CAPPS.get(ca[1]);
      if (!a) return problem(res, 404, 'not_found', 'مش موجود.');
      if (!ca[2]) return res.end(JSON.stringify(detailOf(a)));
      if (!write) return problem(res, 403, 'forbidden', 'مش من صلاحياتك.');
      const b = await readBody(req);
      const allowed =
        {
          submitted: ['under_review', 'shortlisted', 'rejected'],
          under_review: ['shortlisted', 'rejected'],
          shortlisted: ['under_review', 'rejected'],
        }[a.status] ?? [];
      if (!allowed.includes(b.to_status)) return problem(res, 409, 'stage_change_not_allowed', 'مش مسموح.');
      if (b.to_status === 'rejected' && !b.reason_code) return problem(res, 400, 'reason_required', 'السبب مطلوب.');
      a.history.push({
        from_status: a.status,
        to_status: b.to_status,
        changed_by_kind: 'staff',
        reason_code: b.reason_code ?? null,
        note: b.note ?? null,
        changed_at: '2026-12-09T10:00:00.000Z',
      });
      a.status = b.to_status;
      return res.end(JSON.stringify({ application_id: a.id, status: a.status }));
    }
  }
  problem(res, 404, 'not_found', 'مش موجود.');
}).listen(port, '127.0.0.1');
