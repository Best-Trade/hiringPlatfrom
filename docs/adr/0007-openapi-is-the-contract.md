# ADR-0007: The OpenAPI documents are the API contract, checked by a test

Status: **Accepted, implemented** · 2026-12-06

## Context

`specs/openapi` describes 164 operations in four files. Code that drifts from the documents leaves the web app and later clients building against something the API does not do.

## Decision

The OpenAPI files are the **source of truth**. The package `@hiring/contracts` loads them, resolves references across files, and validates a response against its declared schema (Ajv, draft 2020-12). `apps/api/test/contract.test.ts` (C1–C9) checks, for every implemented route:

- the route exists in the documents, and the documents' public routes equal the API's `PUBLIC_ROUTES`;
- real responses, from the real app on a real database, match the declared schema;
- the response has **no undeclared field**. The documents' schemas do not mark `required`, so an extra field would otherwise pass unnoticed.

When code and document disagree, change the **code**, unless the owner decides the document was wrong.

## Evidence

- **[V]** The first run found two real drifts, both fixed in the API: `price_egp` came back as a string (the document says a number) and the subscription response was flat (the document nests `plan`).
- **[V]** `packages/contracts/test/spec.test.ts` (S1–S8) tests the loader itself.
- **Coverage:** 7 of 164 operations are implemented, so only those 7 are checked. The test grows with the API.

## Consequences

Each new route needs its document entry first. Typed clients can be generated from the documents later. The documents' missing `required` lists should be filled in over time; the drift check is a stopgap.

## Exit

Generate the documents from code instead (for example from Zod schemas). That needs the same test, in the other direction.
