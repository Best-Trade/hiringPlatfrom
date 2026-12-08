import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { Operation } from './spec.js';

// OpenAPI 3.1 schemas are JSON Schema 2020-12. `strict: false` tolerates OpenAPI-only keywords (`example`, `x-*`, `nullable`).
const ajv = new Ajv2020({ strict: false, allErrors: true });
const addFormatsFn = addFormats as unknown as (a: typeof ajv) => void;
addFormatsFn(ajv);

type S = Record<string, unknown>;

/**
 * Properties present in the body that the schema does not declare. The spec's schemas leave `additionalProperties` open, so
 * Ajv alone would accept a body with renamed or restructured fields; for a contract, an undeclared field is drift.
 */
export function undeclaredProperties(schema: unknown, body: unknown, at = ''): string[] {
  const sch = schema as S | undefined;
  if (!sch || typeof sch !== 'object') return [];
  const alternatives = [...((sch.oneOf as S[] | undefined) ?? []), ...((sch.anyOf as S[] | undefined) ?? [])];
  if (alternatives.length) {
    const results = alternatives.map((a) => undeclaredProperties(a, body, at));
    return results.find((r) => r.length === 0) ?? results[0] ?? [];
  }
  // allOf: the body may use the properties any part declares (Job = JobInput + id, slug, status...).
  const parts = sch.allOf as S[] | undefined;
  if (parts?.length) {
    const properties = Object.assign(
      {},
      ...parts.map((p) => (p.properties as S | undefined) ?? {}),
      (sch.properties as S | undefined) ?? {},
    );
    const open = parts.some((p) => p.additionalProperties === true) || sch.additionalProperties === true;
    return undeclaredProperties({ type: 'object', properties, ...(open ? { additionalProperties: true } : {}) }, body, at);
  }
  if (Array.isArray(body)) return body.flatMap((item, i) => undeclaredProperties(sch.items, item, `${at}[${i}]`));
  if (body === null || typeof body !== 'object') return [];
  const props = sch.properties as Record<string, unknown> | undefined;
  if (!props || sch.additionalProperties === true) return [];
  return Object.entries(body as S).flatMap(([k, v]) => (k in props ? undeclaredProperties(props[k], v, `${at}.${k}`) : [`${at}.${k}`]));
}

export interface Verdict {
  ok: boolean;
  errors: string[];
}

/**
 * Checks a response body against what the spec promises for that status and content type.
 * A status the spec does not list, or a body where the spec lists none, is a failure: the contract is part of the code.
 */
export function checkResponse(op: Operation, status: number, contentType: string, body: unknown): Verdict {
  const byStatus = op.responses[String(status)];
  if (!byStatus) return { ok: false, errors: [`${op.method} ${op.servedPath}: the spec has no ${status} response`] };
  const type = contentType.split(';')[0]?.trim() ?? '';
  const schema = byStatus[type];
  if (schema === undefined) {
    const declared = Object.keys(byStatus);
    // A status declared with no content makes no promise about the body, except 204 and 205, which must have none.
    if (declared.length === 0) {
      const empty = body === undefined || body === '' || body === null;
      return status === 204 || status === 205
        ? { ok: empty, errors: empty ? [] : [`${status} must have no body`] }
        : { ok: true, errors: [] };
    }
    return {
      ok: false,
      errors: [`${op.method} ${op.servedPath} ${status}: content type "${type}" is not in the spec (${declared.join(', ')})`],
    };
  }
  const validate = ajv.compile(schema as object);
  const errors = validate(body) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message ?? 'invalid'}`);
  for (const extra of undeclaredProperties(schema, body)) errors.push(`${extra}: not declared in the spec`);
  return { ok: errors.length === 0, errors };
}

export function checkRequestBody(op: Operation, contentType: string, body: unknown): Verdict {
  const schema = op.requestBody[contentType.split(';')[0]?.trim() ?? ''];
  if (schema === undefined) return { ok: false, errors: [`no request body of type ${contentType} in the spec`] };
  const validate = ajv.compile(schema as object);
  return validate(body)
    ? { ok: true, errors: [] }
    : { ok: false, errors: (validate.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message ?? 'invalid'}`) };
}
