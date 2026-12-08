// LOCAL ONLY. Walks through the Phase 3 job scenarios (docs/phase-3/BATCH-1-JOBS.md) against the running API (pnpm dev):
// the company writes a job, sends it to review, the admin returns it with a reason, the company fixes it, the admin publishes it,
// it shows on the public list, an edit sends it back to review, and closing it takes it off.
//   pnpm --filter recruit-server dev:seed-auth     (once: the demo company, its owner and recruiter, and the demo admin)
//   pnpm --filter recruit-server dev:try-jobs
// Each run creates new demo jobs in "Demo Co" and closes them at the end.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base32Decode, currentStep, totpCode } from '../src/auth/totp.js';
import { DEV_PASSWORD } from './dev-seed-auth-password.js';

const API = process.env.API_URL ?? 'http://127.0.0.1:3000';
const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', '.env.local');
const b32 = existsSync(envFile) ? /^DEV_ADMIN_TOTP_SECRET=(.+)$/m.exec(readFileSync(envFile, 'utf8'))?.[1]?.trim() : undefined;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: any };
async function call(method: string, path: string, token?: string, body?: unknown): Promise<Res> {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ->  ${got}`);
}
const show = (r: Res) => `${r.status} ${r.body.code ?? r.body.status ?? ''}`.trim();

const job = (title: string) => ({
  category: 'sales',
  title,
  description: 'بيع منتجات الشركة للعملاء (وظيفة تجريبية)',
  city: 'القاهرة',
  employment_type: 'full_time',
  workplace: 'onsite',
  schedule: { work_days: [0, 1, 2, 3, 4], start_time: '09:00', end_time: '17:00', weekly_hours: 40 },
  salary: { min: 8000, max: 12000, basis: 'net', show_in_ad: true },
  requirements: [{ kind: 'must', text: 'خبرة مبيعات سنة' }],
  screening_questions: [{ qtype: 'yes_no', prompt: 'تقدر تبدأ خلال أسبوعين؟', required: true }],
});

async function main() {
  if ((await fetch(`${API}/health/ready`).catch(() => null))?.status !== 200)
    throw new Error(`the API is not running on ${API}: start it with pnpm dev`);
  if (!b32) throw new Error('run `pnpm --filter recruit-server dev:seed-auth` first');

  const owner = (await call('POST', '/v1/auth/staff/login', undefined, { email: 'owner@demo.test', password: DEV_PASSWORD })).body
    .access_token;
  const recruiter = (await call('POST', '/v1/auth/staff/login', undefined, { email: 'recruiter@demo.test', password: DEV_PASSWORD })).body
    .access_token;
  const code = await totpCode(base32Decode(b32), currentStep());
  const adminLogin = await call('POST', '/v1/auth/staff/login', undefined, {
    email: 'admin@demo.test',
    password: DEV_PASSWORD,
    totp: code,
  });
  const admin = adminLogin.body.access_token;
  if (!owner || !recruiter || !admin)
    throw new Error(
      `demo login failed (admin: ${show(adminLogin)}); run dev:seed-auth again, or wait 30 seconds if a TOTP code was just used`,
    );

  const stamp = new Date().toISOString().slice(11, 19);
  const created = await call('POST', '/v1/company/jobs', recruiter, job(`مندوب مبيعات ${stamp}`));
  const id = created.body.id as string;
  check('1 the recruiter creates a job; it starts as a draft', created.status === 201 && created.body.status === 'draft', show(created));

  const pub0 = await call('GET', '/v1/public/jobs');
  const isPublic = async () => ((await call('GET', '/v1/public/jobs')).body.items as Array<{ id: string }>).some((j) => j.id === id);
  check('2 a draft is not on the public list', pub0.status === 200 && !(await isPublic()), `${pub0.status}`);

  const sub = await call('POST', `/v1/company/jobs/${id}/submit-for-review`, owner);
  check('3 the owner sends it to review', sub.status === 200 && sub.body.status === 'pending_review', show(sub));

  const queue = await call('GET', '/v1/admin/jobs/review-queue', admin);
  const inQueue = (queue.body as Array<{ id: string; flags: string[] }>).find?.((j) => j.id === id);
  check(
    '4 the admin sees it in the review queue',
    queue.status === 200 && Boolean(inQueue),
    `${queue.status} flags ${JSON.stringify(inQueue?.flags)}`,
  );

  const noReason = await call('POST', `/v1/admin/jobs/${id}/review`, admin, { decision: 'return_to_company' });
  check('5 returning it without a reason is refused', noReason.status === 400, show(noReason));

  const back = await call('POST', `/v1/admin/jobs/${id}/review`, admin, {
    decision: 'return_to_company',
    reason_code: 'unclear_tasks',
    note: 'وضّح المهام',
  });
  const seen = await call('GET', `/v1/company/jobs/${id}`, owner);
  check(
    '6 the admin returns it; the company reads the reason',
    back.body.status === 'draft' && seen.body.review?.reason_code === 'unclear_tasks',
    `${show(back)} reason ${seen.body.review?.reason_code}`,
  );

  const fixed = await call('PATCH', `/v1/company/jobs/${id}`, owner, {
    ...job(`مندوب مبيعات ${stamp}`),
    description: 'بيع المنتجات ومتابعة العملاء يوميًا',
  });
  await call('POST', `/v1/company/jobs/${id}/submit-for-review`, owner);
  const published = await call('POST', `/v1/admin/jobs/${id}/review`, admin, { decision: 'publish' });
  check(
    '7 the company fixes it, sends it again, the admin publishes it; it is public',
    fixed.status === 200 && published.body.status === 'published' && (await isPublic()),
    show(published),
  );

  const edit = await call('PATCH', `/v1/company/jobs/${id}`, owner, {
    ...job(`مندوب مبيعات ${stamp}`),
    salary: { min: 9000, max: 13000, basis: 'net' },
  });
  check(
    '8 changing the salary of a live job sends it back to review and off the public list',
    edit.body.status === 'pending_review' && !(await isPublic()),
    show(edit),
  );

  const other = await call('GET', '/v1/company/jobs/00000000-0000-0000-0000-000000000000', owner);
  check("9 a job that is not this company's answers 404", other.status === 404, show(other));

  const closed = await call('POST', `/v1/company/jobs/${id}/close`, owner);
  const twice = await call('POST', `/v1/company/jobs/${id}/close`, owner);
  check(
    '10 the owner closes it; closing again is refused',
    closed.body.status === 'closed' && twice.status === 409,
    `${show(closed)} / ${show(twice)}`,
  );

  const asOwner = await call('GET', '/v1/admin/jobs/review-queue', owner);
  check('11 a company token cannot open the admin queue', asOwner.status === 403, show(asOwner));

  console.log(failed === 0 ? '\nAll scenarios passed.' : `\n${failed} scenario(s) failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
