# Specification import

Source: `E:Platform-Plan.zip`, imported 5 December 2026 with the owner's approval. The originals were not changed.

172 files were copied and compared byte for byte. `node_modules` was excluded.

## One intentional change after import

`apps/api/test/helpers.ts`: the migration folder path and the four migration file names, because the layout changed. No test logic changed. The SHA-256 below is the value **before** this edit.

## Renames

Migrations received timestamp names so the Supabase CLI can order them. Their content is unchanged. The order is `schema, 002, 003, 004, 005`.

**Do not edit the five imported migrations.** Add a new migration instead.

References inside the imported documents still use the old names and folders (for example `for-developers/schema.sql` or `../server`). Use this table to translate them.

## Files

| Original path in zip | Repository path | SHA-256 (first 16) |
|---|---|---|
| `1-Core/for-developers/002_post_hire.sql` | `supabase/migrations/20261202000002_post_hire.sql` | `744ab39fbed2a2fd` |
| `1-Core/for-developers/004_growth_trust.sql` | `supabase/migrations/20261202000004_growth_trust.sql` | `3babd2bdc28d4261` |
| `1-Core/for-developers/005_otp_sessions.sql` | `supabase/migrations/20261202000005_otp_sessions.sql` | `23781206cc2498e1` |
| `1-Core/for-developers/openapi-growth.yaml` | `specs/openapi/openapi-growth.yaml` | `a4bc0a32b1ae8e81` |
| `1-Core/for-developers/openapi.yaml` | `specs/openapi/openapi.yaml` | `986dd3df64576846` |
| `1-Core/for-developers/schema.sql` | `supabase/migrations/20261202000001_schema.sql` | `03af37feac888eac` |
| `1-Core/for-developers/tests/growth_trust_test.sql` | `supabase/tests/growth_trust_test.sql` | `4b1914273634faf6` |
| `1-Core/for-developers/tests/isolation_and_rules_test.sql` | `supabase/tests/isolation_and_rules_test.sql` | `60a0de0df9a8a3ea` |
| `1-Core/for-developers/tests/post_hire_test.sql` | `supabase/tests/post_hire_test.sql` | `d6f5d9c4e8ff6b76` |
| `1-Core/for-developers/tests/privacy_test.sql` | `supabase/tests/privacy_test.sql` | `e2a5d1a29b89ce7b` |
| `1-Core/server/.env.example` | `apps/api/.env.example` | `73ab4fa4ca3339d4` |
| `1-Core/server/.gitignore` | `apps/api/.gitignore` | `1d1e0e64dd7d274f` |
| `1-Core/server/package-lock.json` | `apps/api/package-lock.json` | `7cae1c1c8e104aa3` |
| `1-Core/server/package.json` | `apps/api/package.json` | `c163d8c87a7c48ed` |
| `1-Core/server/src/app.ts` | `apps/api/src/app.ts` | `201320e541922e7f` |
| `1-Core/server/src/auth/jwt.ts` | `apps/api/src/auth/jwt.ts` | `11af8c864e2b513e` |
| `1-Core/server/src/auth/otp.ts` | `apps/api/src/auth/otp.ts` | `0f1c63e03f2a3b9a` |
| `1-Core/server/src/db/pg.ts` | `apps/api/src/db/pg.ts` | `9cbd601cd253ea55` |
| `1-Core/server/src/db/session.ts` | `apps/api/src/db/session.ts` | `84957f27c45e0d72` |
| `1-Core/server/src/errors.ts` | `apps/api/src/errors.ts` | `48935a2ce9bcb04f` |
| `1-Core/server/src/main.ts` | `apps/api/src/main.ts` | `90814cd90a24a4d1` |
| `1-Core/server/src/routes/auth.ts` | `apps/api/src/routes/auth.ts` | `ab0f9a2a0f1e805e` |
| `1-Core/server/src/routes/index.ts` | `apps/api/src/routes/index.ts` | `09423abcbc0dc1e8` |
| `1-Core/server/test/api.test.ts` | `apps/api/test/api.test.ts` | `6038bde1927bbac9` |
| `1-Core/server/test/auth.test.ts` | `apps/api/test/auth.test.ts` | `8c2e194960803ead` |
| `1-Core/server/test/helpers.ts` | `apps/api/test/helpers.ts` | `00e1f4718f807dd2` |
| `1-Core/server/tsconfig.json` | `apps/api/tsconfig.json` | `104110cfb4dcb92a` |
| `3-First-90-Days/for-developers/openapi-post-hire.yaml` | `specs/openapi/openapi-post-hire.yaml` | `f733170b6b7281b2` |
| `4-Internships/for-developers/003_internships.sql` | `supabase/migrations/20261202000003_internships.sql` | `3532446e29adf549` |
| `4-Internships/for-developers/openapi-internships.yaml` | `specs/openapi/openapi-internships.yaml` | `e52ecd3c3f2f879b` |
| `4-Internships/for-developers/tests/internships_test.sql` | `supabase/tests/internships_test.sql` | `1a481c015667ea11` |

The other 141 files (product documents, mock-ups and PDFs) keep their original folder structure under `docs/product/source/`, so relative links between documents and screens still work. PDFs from the zip root are in `docs/product/source/pdf/`.
