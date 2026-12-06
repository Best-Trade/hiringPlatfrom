import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

/**
 * The API contract is the set of OpenAPI documents in specs/openapi. They reference each other
 * (`./openapi.yaml#/components/schemas/TokenPair`), so they are read together and every $ref is replaced by the
 * schema it points to. The result is a flat list of operations, each with ready-to-validate response schemas.
 */
export const SPEC_DIR = fileURLToPath(new URL('../../../specs/openapi/', import.meta.url));
export const SPEC_FILES = ['openapi.yaml', 'openapi-growth.yaml', 'openapi-post-hire.yaml', 'openapi-internships.yaml'] as const;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

export interface Operation {
  method: string; // upper case
  /** Path as written in the spec, e.g. /me/applications/{id}/withdraw */
  path: string;
  /** Path as served, with the server prefix, e.g. /v1/me/applications/{id}/withdraw */
  servedPath: string;
  operationId: string;
  file: string;
  /** `security: []` on the operation: callable without a token. Everything else needs one (default deny). */
  public: boolean;
  roles: string[];
  /** status code -> content type -> dereferenced JSON Schema */
  responses: Record<string, Record<string, unknown>>;
  /** content type -> dereferenced JSON Schema of the request body */
  requestBody: Record<string, unknown>;
}

export interface Spec {
  operations: Operation[];
  /** Same method+path defined in more than one file: the later file silently hides the earlier one, so there must be none. */
  duplicates: string[];
  /** $refs that point nowhere. */
  brokenRefs: string[];
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];

export function loadSpec(dir: string = SPEC_DIR, files: readonly string[] = SPEC_FILES): Spec {
  const docs = new Map<string, Obj>(files.map((f) => [f, parse(readFileSync(`${dir}${f}`, 'utf8')) as Obj]));
  const brokenRefs: string[] = [];
  const memo = new Map<string, Json>();

  const pointer = (file: string, ptr: string): Json | undefined => {
    let node: Json | undefined = docs.get(file);
    for (const raw of ptr
      .replace(/^#?\/?/, '')
      .split('/')
      .filter(Boolean)) {
      const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
      node = node !== null && typeof node === 'object' && !Array.isArray(node) ? node[key] : undefined;
    }
    return node;
  };

  const deref = (node: Json, file: string, stack: string[]): Json => {
    if (Array.isArray(node)) return node.map((n) => deref(n, file, stack));
    if (node === null || typeof node !== 'object') return node;
    const ref = node.$ref;
    if (typeof ref === 'string') {
      const [target = '', ptr = ''] = ref.split('#');
      const targetFile = target ? target.replace(/^\.\//, '') : file;
      const id = `${targetFile}#${ptr}`;
      if (stack.includes(id)) return {}; // recursive schema: accept anything at the recursion point
      if (memo.has(id)) return memo.get(id)!;
      const found = docs.has(targetFile) ? pointer(targetFile, ptr) : undefined;
      if (found === undefined) {
        brokenRefs.push(`${file}: ${ref}`);
        return {};
      }
      const out = deref(found, targetFile, [...stack, id]);
      memo.set(id, out);
      return out;
    }
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, deref(v, file, stack)]));
  };

  const operations: Operation[] = [];
  const seen = new Map<string, string>();
  const duplicates: string[] = [];
  for (const [file, doc] of docs) {
    const server = ((doc.servers as Obj[] | undefined)?.[0]?.url as string | undefined) ?? '';
    const prefix = server ? new URL(server).pathname.replace(/\/$/, '') : '';
    for (const [path, item] of Object.entries((doc.paths as Obj | undefined) ?? {})) {
      for (const method of METHODS) {
        const op = (item as Obj)[method] as Obj | undefined;
        if (!op) continue;
        const key = `${method.toUpperCase()} ${prefix}${path}`;
        if (seen.has(key)) duplicates.push(`${key} (${seen.get(key)} and ${file})`);
        seen.set(key, file);
        const responses: Operation['responses'] = {};
        for (const [status, res] of Object.entries((op.responses as Obj | undefined) ?? {})) {
          const content = ((deref(res, file, []) as Obj).content as Obj | undefined) ?? {};
          responses[status] = Object.fromEntries(Object.entries(content).map(([ct, v]) => [ct, (v as Obj).schema ?? {}]));
        }
        const bodyContent = (((deref((op.requestBody as Json) ?? {}, file, []) as Obj).content as Obj | undefined) ?? {}) as Obj;
        operations.push({
          method: method.toUpperCase(),
          path,
          servedPath: `${prefix}${path}`,
          operationId: String(op.operationId ?? ''),
          file,
          public: Array.isArray(op.security) && op.security.length === 0,
          roles: ((op['x-roles'] as string[] | undefined) ?? []).map(String),
          responses,
          requestBody: Object.fromEntries(Object.entries(bodyContent).map(([ct, v]) => [ct, (v as Obj).schema ?? {}])),
        });
      }
    }
  }
  return { operations, duplicates, brokenRefs };
}

/** `/v1/me/applications/{id}/withdraw` and Hono's `/v1/me/applications/:id/withdraw` are the same route. */
export const normalizePath = (p: string): string => p.replace(/:([A-Za-z_][\w]*)\??/g, '{$1}');
