// Access-token hardening (S11, S17): a token is accepted only with a known kid, the right issuer and audience, and an expiry.
import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeProtectedHeader } from 'jose';
import { signAccessToken } from '../src/auth/otp.js';
import { verifyToken, type JwtConfig } from '../src/auth/jwt.js';
import { AUDIENCE, CAND, ISSUER, JWT_CFG, KID, SECRET, token, type TokenOptions } from './helpers.js';

const claims = { actor_kind: 'candidate', sub: CAND, candidate_id: CAND };
const refused = (o: TokenOptions, cfg: JwtConfig = JWT_CFG) => async () => assert.rejects(async () => verifyToken(await token(claims, o), cfg));

test('J1 a token with kid, iss, aud and exp is accepted', async () => {
  assert.equal((await verifyToken(await token(claims), JWT_CFG)).actor_kind, 'candidate');
});
test('J2 no exp = refused (a token must expire)', refused({ exp: null }));
test('J3 expired = refused', refused({ exp: '-1m' }));
test('J4 no iss = refused', refused({ iss: null }));
test('J5 wrong iss = refused', refused({ iss: 'https://evil.test' }));
test('J6 no aud = refused', refused({ aud: null }));
test('J7 wrong aud = refused', refused({ aud: 'another-service' }));
test('J8 no kid = refused', refused({ kid: null }));
test('J9 unknown kid = refused', refused({ kid: 'nope' }));
test('J10 another algorithm = refused', refused({ alg: 'HS512' }));
test('J11 wrong secret = refused', refused({ secret: 'x'.repeat(40) }));

test('J12 rotation: an old key still verifies while it is listed, and a kid cannot be paired with another key', async () => {
  const OLD = 'old-secret-old-secret-old-secret-0001';
  const rotated: JwtConfig = { keys: { 'k-old': OLD, [KID]: SECRET }, activeKid: KID, issuer: ISSUER, audience: AUDIENCE };
  assert.ok(await verifyToken(await token(claims, { kid: 'k-old', secret: OLD }), rotated));
  assert.ok(await verifyToken(await token(claims), rotated));
  await assert.rejects(async () => verifyToken(await token(claims, { kid: 'k-old', secret: SECRET }), rotated));
  // once the old key is removed from the ring, its tokens stop working
  await assert.rejects(async () => verifyToken(await token(claims, { kid: 'k-old', secret: OLD }), JWT_CFG));
});

test('J13 tokens the API signs carry kid, iss and aud, and verify against the same config', async () => {
  const t = await signAccessToken({ jwt: JWT_CFG, otpPepper: 'p'.repeat(32), accessTtlSeconds: 900 }, CAND);
  assert.equal(decodeProtectedHeader(t).kid, KID);
  const c = await verifyToken(t, JWT_CFG);
  assert.equal(c.actor_kind, 'candidate');
});

test('J14 each actor type has its own audience: a staff or admin token with another type\'s audience is refused', async () => {
  const staff = { actor_kind: 'staff', sub: CAND, company_id: CAND };
  const admin = { actor_kind: 'admin', sub: CAND };
  assert.equal((await verifyToken(await token(staff), JWT_CFG)).actor_kind, 'staff');
  assert.equal((await verifyToken(await token(admin), JWT_CFG)).actor_kind, 'admin');
  await assert.rejects(async () => verifyToken(await token(staff, { aud: AUDIENCE }), JWT_CFG));             // candidate audience
  await assert.rejects(async () => verifyToken(await token(admin, { aud: `${AUDIENCE}:staff` }), JWT_CFG)); // staff audience
  await assert.rejects(async () => verifyToken(await token(claims, { aud: `${AUDIENCE}:admin` }), JWT_CFG)); // candidate claims, admin audience
});
