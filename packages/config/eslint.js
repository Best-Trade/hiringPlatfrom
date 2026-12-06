import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const QUERY = "CallExpression[callee.property.name='query']";
// Raw strings: the backslashes belong to the regular expressions inside the selectors.
const SESSION_SETTING = String.raw`set_config\s*\([^()]*,\s*(false|\$\d+)\s*\)`;
const SET_STATEMENT = String.raw`(^|;)\s*set\s+(?!local\b|transaction\b)`;

/**
 * Rules that keep tenant context from outliving its request (TD-28, ADR-0004). One request is one transaction, so every
 * setting must be transaction-local: set_config(..., true) and SET LOCAL. A session-level setting on a pooled connection
 * would carry one caller's context into the next caller's request. These look at SQL written as a literal in a query()
 * call; SQL built any other way is already refused by the interpolation rules, and the pool-of-size-1 test covers the rest.
 * Exported so a test can prove each rule fires.
 */
export const sqlSessionRules = [
  {
    selector: `${QUERY} > Literal.arguments:first-child[value=/${SESSION_SETTING}/i]`,
    message:
      'set_config must be transaction-local: pass the literal true as the third argument (a session-level setting leaks to the next request).',
  },
  {
    selector: `${QUERY} > TemplateLiteral.arguments:first-child > TemplateElement[value.raw=/${SESSION_SETTING}/i]`,
    message:
      'set_config must be transaction-local: pass the literal true as the third argument (a session-level setting leaks to the next request).',
  },
  {
    selector: `${QUERY} > Literal.arguments:first-child[value=/${SET_STATEMENT}/i]`,
    message: 'Use SET LOCAL, never a session-level SET (it would leak to the next request on a pooled connection).',
  },
  {
    selector: `${QUERY} > TemplateLiteral.arguments:first-child > TemplateElement[value.raw=/${SET_STATEMENT}/i]`,
    message: 'Use SET LOCAL, never a session-level SET (it would leak to the next request on a pooled connection).',
  },
];

/**
 * Shared ESLint setup for Node packages.
 * @param {string} tsconfigRootDir directory of the consuming package
 */
export function nodeConfig(tsconfigRootDir) {
  return defineConfig(
    globalIgnores(['dist/', 'coverage/', '.turbo/', '.wrangler/']),
    js.configs.recommended,
    tseslint.configs.recommended,
    {
      files: ['**/*.ts'],
      languageOptions: {
        globals: globals.node,
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        // A forgotten await inside a transaction commits before the work is done.
        '@typescript-eslint/no-floating-promises': [
          'error',
          // node:test collects the promises returned by its own test functions.
          { allowForKnownSafeCalls: [{ from: 'package', name: ['test', 'it', 'describe', 'suite'], package: 'node:test' }] },
        ],
        '@typescript-eslint/no-misused-promises': 'error',
      },
    },
    {
      // Tenant isolation trusts the session context (finding S12), so SQL is never built from strings.
      files: ['src/**/*.ts'],
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector: "CallExpression[callee.property.name='query'] > TemplateLiteral.arguments:first-child[expressions.length>0]",
            message: 'Pass values as query parameters ($1, $2), not by interpolating into SQL.',
          },
          {
            selector: "CallExpression[callee.property.name='query'] > BinaryExpression.arguments:first-child",
            message: 'Pass values as query parameters ($1, $2), not by concatenating SQL.',
          },
          ...sqlSessionRules,
        ],
      },
    },
  );
}
