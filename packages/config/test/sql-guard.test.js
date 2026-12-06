// Proves the SQL session rules fire on what they must catch and stay quiet on what the API really does.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { sqlSessionRules } from '../eslint.js';

const linter = new Linter({ configType: 'flat' });
const config = [
  { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser }, rules: { 'no-restricted-syntax': ['error', ...sqlSessionRules] } },
];
const lint = (code) => linter.verify(code, config, 'probe.ts').map((m) => m.message);

const bad = {
  'set_config with false': 'tx.query("SELECT set_config(\'app.company_id\', $1, false)", [id]);',
  'set_config with a parameter as the third argument': 'tx.query("SELECT set_config(\'app.company_id\', $1, $2)", [id, flag]);',
  'set_config with false in a template': "tx.query(`SELECT set_config('app.x', '1', false)`);",
  'plain SET': "tx.query('SET app.company_id = 1');",
  'SET SESSION': "tx.query('SET SESSION app.company_id = 1');",
  'lower-case set': "tx.query('set search_path = public');",
  'SET after a statement': "tx.query('SELECT 1; SET ROLE app_user');",
  'SET in a template': 'tx.query(`\n  SET ROLE app_user`);',
};
for (const [name, code] of Object.entries(bad)) {
  test(`refuses ${name}`, () => assert.equal(lint(code).length, 1, `expected one report for: ${code}`));
}

const good = {
  'transaction-local set_config (what withSession does)':
    "tx.query(\"SELECT set_config('app.actor_kind', $1, true), set_config('app.company_id', $2, true)\", [a, b]);",
  'set_config in a template': "tx.query(`SELECT set_config('app.a', $1, true),\n set_config('app.b', $2, true)`, [a, b]);",
  'SET LOCAL': "tx.query('SET LOCAL ROLE app_user');",
  'SET TRANSACTION': "tx.query('SET TRANSACTION READ ONLY');",
  'UPDATE ... SET': "tx.query('UPDATE app.jobs SET title = $1 WHERE id = $2', [t, id]);",
  'a query that is not SQL text at all': 'tx.query(sql, params);',
};
for (const [name, code] of Object.entries(good)) {
  test(`allows ${name}`, () => assert.deepEqual(lint(code), []));
}
