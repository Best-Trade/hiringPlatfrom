import { nodeConfig } from '@hiring/config/eslint';

export default [{ ignores: ['.next/', 'next-env.d.ts', 'playwright-report/', 'test-results/'] }, ...nodeConfig(import.meta.dirname)];
