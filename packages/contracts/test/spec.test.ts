// The spec documents themselves must be sound before anything is checked against them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkResponse, loadSpec, normalizePath } from '../src/index.js';

const spec = loadSpec();

test('S1 the four documents load and describe a real API', () => {
  assert.ok(spec.operations.length > 100, `only ${spec.operations.length} operations`);
});
test('S2 every $ref in every document points at something that exists', () => {
  assert.deepEqual(spec.brokenRefs, []);
});
test('S3 no method+path is defined twice across the documents', () => {
  assert.deepEqual(spec.duplicates, []);
});
test('S4 operationIds are present and unique (clients are generated from them)', () => {
  const ids = spec.operations.map((o) => o.operationId);
  assert.ok(ids.every(Boolean), 'an operation has no operationId');
  assert.equal(new Set(ids).size, ids.length, 'duplicate operationId');
});
test('S5 every served path starts with /v1', () => {
  assert.ok(spec.operations.every((o) => o.servedPath.startsWith('/v1/')));
});
test('S6 route paths from Hono and from the spec compare equal after normalising', () => {
  assert.equal(normalizePath('/v1/me/applications/:id/withdraw'), '/v1/me/applications/{id}/withdraw');
});
test('S7 the response checker accepts a conforming body and rejects a wrong one', () => {
  const op = spec.operations.find((o) => o.operationId === 'getMyApplicationQuota')!;
  assert.ok(checkResponse(op, 200, 'application/json', { used: 1, weekly_limit: 5, resets_at: '2026-12-12T22:00:00Z' }).ok);
  assert.ok(!checkResponse(op, 200, 'application/json', { used: 'one' }).ok);
  assert.ok(!checkResponse(op, 418, 'application/json', {}).ok, 'a status the spec does not list must fail');
});
test('S8 a field the schema does not declare is reported as drift, at any depth', () => {
  const op = spec.operations.find((o) => o.operationId === 'getMySubscription')!;
  const flat = checkResponse(op, 200, 'application/json', { plan_code: 'basic', status: 'active' });
  assert.ok(!flat.ok);
  assert.ok(flat.errors.some((e) => e.includes('.plan_code')));
  assert.ok(checkResponse(op, 200, 'application/json', { plan: { code: 'basic' }, status: 'active' }).ok);
  assert.ok(!checkResponse(op, 200, 'application/json', { plan: { code: 'basic', secret_cost: 1 }, status: 'active' }).ok);
});
