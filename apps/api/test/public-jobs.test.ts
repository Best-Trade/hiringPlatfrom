// GET /v1/public/jobs: anyone can read published jobs; nothing private leaks; filters, facets and paging work.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { inject, testClientIp, JWT_CFG, PEPPER, makeTestDb, A, B, OWNER_A } from './helpers.js';
import type { Router } from '../src/types.js';

let app: Router;
interface Page { items: Array<Record<string, unknown> & { slug: string }>; facets: Record<string, Record<string, number>>; next_cursor: string | null }
const job = (slug: string, o: { company?: string; category?: string; city?: string; type?: string; place?: string; status?: string; show?: boolean; conf?: boolean; at: string; exp?: string }) =>
  `INSERT INTO app.jobs(company_id,slug,category,title,description,city,employment_type,workplace,work_days,start_time,end_time,weekly_hours,salary_min,salary_max,salary_basis,show_salary,confidential,status,published_at,expires_at,created_by)
   VALUES ('${o.company ?? A}','${slug}','${o.category ?? 'sales'}','وظيفة ${slug}','وصف ${slug} مبيعات','${o.city ?? 'القاهرة'}','${o.type ?? 'full_time'}','${o.place ?? 'onsite'}','{0,1,2,3,4}','09:00','17:00',40,
           8000,10000,'net',${o.show ?? false},${o.conf ?? false},'${o.status ?? 'published'}',${o.status === 'draft' ? 'NULL' : `'${o.at}'`},${o.exp ? `'${o.exp}'` : 'NULL'},'${OWNER_A}');`;

before(async () => {
  const { db, raw } = await makeTestDb();
  await raw.exec([
    job('j-open-1', { at: '2026-12-01T10:00:00Z', show: true }),
    job('j-open-2', { at: '2026-12-02T10:00:00Z', category: 'design', city: 'الجيزة', place: 'remote', conf: true }),
    job('j-open-3', { at: '2026-12-03T10:00:00Z', type: 'part_time', company: B }),
    job('j-draft', { at: '2026-12-04T10:00:00Z', status: 'draft' }),
    job('j-expired', { at: '2026-11-01T10:00:00Z', exp: '2026-11-15T10:00:00Z' }),
  ].join('\n'));
  app = buildApp({ db, jwt: JWT_CFG, clientIp: testClientIp, otpPepper: PEPPER, sms: { async sendOtp() {} , async sendText() {} } });
});
const get = async (qs = '') => { const r = await inject(app, { method: 'GET', url: `/v1/public/jobs${qs}`, headers: {} }); return { status: r.statusCode, body: r.json() as Page }; };

test('P1 works without a token and lists only published, unexpired jobs, newest first', async () => {
  const { status, body } = await get();
  assert.equal(status, 200);
  assert.deepEqual(body.items.map((j: { slug: string }) => j.slug), ['j-open-3', 'j-open-2', 'j-open-1']);
  assert.equal(body.next_cursor, null);
});

test('P2 hides what the company chose to hide: salary and a confidential name', async () => {
  const { body } = await get();
  const by = Object.fromEntries(body.items.map((j) => [j.slug, j])) as Record<string, Record<string, unknown>>;
  assert.deepEqual(by['j-open-1']!.salary, { min: 8000, max: 10000, basis: 'net' });
  assert.equal(by['j-open-1']!.company_name, 'A');
  assert.equal(by['j-open-2']!.salary, null);
  assert.equal(by['j-open-2']!.company_name, null);
});

test('P3 shows only what the spec says a visitor may see (no internal fields)', async () => {
  const { body } = await get();
  const keys = Object.keys(body.items[0]!).sort();
  assert.deepEqual(keys, ['area', 'category', 'city', 'company_name', 'description', 'employment_type', 'expires_at', 'id', 'industry', 'published_at', 'salary', 'schedule', 'slug', 'title', 'typical_response_days', 'workplace']);
  assert.deepEqual(body.items[0]!.schedule, { work_days: [0, 1, 2, 3, 4], shift: 'none', start_time: '09:00', end_time: '17:00', weekly_hours: 40 });
});

test('P4 filters combine, and facets count what the filters match', async () => {
  let r = (await get('?category=design')).body;
  assert.deepEqual(r.items.map((j: { slug: string }) => j.slug), ['j-open-2']);
  assert.deepEqual(r.facets.category, { design: 1 });
  r = (await get('?employment_type=part_time&city=' + encodeURIComponent('القاهرة'))).body;
  assert.deepEqual(r.items.map((j: { slug: string }) => j.slug), ['j-open-3']);
  r = (await get('?q=' + encodeURIComponent('وظيفة j-open-1'))).body;
  assert.deepEqual(r.items.map((j: { slug: string }) => j.slug), ['j-open-1']);
  r = (await get()).body;
  assert.deepEqual(r.facets.workplace, { onsite: 2, remote: 1 });
  assert.equal(Object.values(r.facets.city as Record<string, number>).reduce((a, b) => a + b, 0), 3);
});

test('P5 a search text with SQL wildcard characters matches them literally, not as a pattern', async () => {
  assert.deepEqual((await get('?q=%25')).body.items, []);
  assert.deepEqual((await get('?q=_')).body.items, []);
});

test('P6 paging walks every job once with a cursor', async () => {
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 5; i++) {
    const { body } = await get(`?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
    seen.push(...body.items.map((j: { slug: string }) => j.slug));
    cursor = body.next_cursor;
    if (!cursor) break;
  }
  assert.deepEqual(seen, ['j-open-3', 'j-open-2', 'j-open-1']);
});

test('P7 bad input is a 400 problem, never a 500', async () => {
  for (const qs of ['?limit=0', '?limit=101', '?limit=abc', '?category=nope', '?cursor=not-a-cursor', '?cursor=' + Buffer.from('{"p":"x","i":"y"}').toString('base64url')]) {
    const r = await inject(app, { method: 'GET', url: `/v1/public/jobs${qs}`, headers: {} });
    assert.equal(r.statusCode, 400, qs);
    assert.match(String(r.headers['content-type']), /application\/problem\+json/);
  }
});
