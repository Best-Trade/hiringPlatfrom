// A stand-in for the API's GET /v1/public/jobs, so the browser tests need no database. Synthetic data only.
// q=none gives an empty list, q=boom gives a server error, a cursor gives the second page.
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
  schedule: { work_days: [0, 1, 2, 3, 4], shift: 'none', weekly_hours: 40 },
  salary: null,
  company_name: 'شركة تجريبية',
  industry: null,
  published_at: '2026-12-01T10:00:00.000Z',
  expires_at: null,
  typical_response_days: null,
  ...extra,
});

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  res.setHeader('content-type', 'application/json');
  if (url.pathname !== '/v1/public/jobs') {
    res.statusCode = 404;
    return res.end('{}');
  }
  const q = url.searchParams.get('q');
  if (q === 'boom') {
    res.statusCode = 500;
    return res.end('{"code":"internal_error"}');
  }
  const facets = { category: {}, city: {}, employment_type: {}, workplace: {} };
  if (q === 'none') return res.end(JSON.stringify({ items: [], facets, next_cursor: null }));
  if (url.searchParams.get('cursor')) {
    return res.end(JSON.stringify({ items: [job(3, { title: 'محاسب تجريبي' })], facets, next_cursor: null }));
  }
  const items = [
    job(1, { title: 'مندوب مبيعات تجريبي', salary: { min: 8000, max: 10000, basis: 'net' } }),
    job(2, { title: 'مصمم تجريبي', company_name: null, workplace: 'remote', employment_type: 'part_time' }),
  ];
  res.end(JSON.stringify({ items, facets, next_cursor: 'page-2' }));
}).listen(port, '127.0.0.1');
