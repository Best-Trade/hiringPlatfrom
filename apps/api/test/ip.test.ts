import assert from 'node:assert/strict';
import test from 'node:test';
import { pickClientIp } from '../src/runtime/node.js';

test('I1 without a trusted proxy the socket address is used and X-Forwarded-For is ignored', () => {
  assert.equal(pickClientIp('203.0.113.9', '1.2.3.4', false), '203.0.113.9');
});
test('I2 behind a trusted proxy the last X-Forwarded-For entry is used, not one the client could forge', () => {
  assert.equal(pickClientIp('10.0.0.1', '6.6.6.6, 198.51.100.7', true), '198.51.100.7');
  assert.equal(pickClientIp('10.0.0.1', '198.51.100.7', true), '198.51.100.7');
});
test('I3 with a trusted proxy but no header, or no address at all, it still answers', () => {
  assert.equal(pickClientIp('10.0.0.1', undefined, true), '10.0.0.1');
  assert.equal(pickClientIp(undefined, undefined, false), 'unknown');
});
