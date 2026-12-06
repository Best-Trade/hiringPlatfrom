import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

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
        ],
      },
    },
  );
}
