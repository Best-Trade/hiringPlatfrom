// The spec documents themselves must be sound before anything is checked against them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkResponse, loadSpec, normalizePath, undeclaredProperties } from '../src/index.js';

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

// Structure, not just references: each document must be a valid OpenAPI 3.1 document (the official meta-schema).
// Before this, the documents had never been through a validator (Phase 0 roadmap, step 5).
test('S8b allOf: a field declared by any part is fine, one declared by none is drift', () => {
  const schema = {
    allOf: [
      { type: 'object', properties: { a: { type: 'string' } } },
      { type: 'object', properties: { b: { type: 'object', properties: { c: {} } } } },
    ],
  };
  assert.deepEqual(undeclaredProperties(schema, { a: 'x', b: { c: 1 } }), []);
  assert.deepEqual(undeclaredProperties(schema, { a: 'x', b: { c: 1, d: 2 }, e: 3 }), ['.b.d', '.e']);
});
test('S9 every document is a valid OpenAPI 3.1 document', async () => {
  const { Validator } = await import('@seriousme/openapi-schema-validator');
  const { readFileSync } = await import('node:fs');
  const { parse } = await import('yaml');
  const { SPEC_DIR, SPEC_FILES } = await import('../src/spec.js');
  type Doc = Record<string, unknown> & { components?: Record<string, Record<string, unknown>> };
  const read = (file: string): Doc => parse(readFileSync(SPEC_DIR + file, 'utf8')) as Doc;
  const root = read('openapi.yaml');
  // The validator resolves only references inside one document. The other files point at
  // "./openapi.yaml#/components/...", so for them the shared components are copied in and the
  // pointers made local. Their own components win; a name clash would be a spec error anyway.
  const standalone = (file: string): Doc => {
    const doc = read(file);
    if (file === 'openapi.yaml') return doc;
    const copy = JSON.parse(JSON.stringify(doc).replaceAll('"./openapi.yaml#/', '"#/')) as Doc;
    copy.components ??= {};
    for (const [kind, entries] of Object.entries(root.components ?? {})) {
      copy.components[kind] = { ...entries, ...(copy.components[kind] ?? {}) };
    }
    return copy;
  };
  for (const file of SPEC_FILES) {
    const validator = new Validator();
    const result = await validator.validate(standalone(file));
    assert.ok(
      result.valid,
      `${file} is not a valid OpenAPI document:
  ${JSON.stringify(result.errors ?? []).slice(0, 800)}`,
    );
    assert.equal(validator.version, '3.1', `${file} should be OpenAPI 3.1`);
  }
});
