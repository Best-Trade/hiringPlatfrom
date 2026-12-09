import { defineConfig } from '@playwright/test';

// The ports can be moved (E2E_PORT, E2E_FAKE_API_PORT) so that two checkouts on one machine do not talk to each other's servers.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const FAKE_API_PORT = Number(process.env.E2E_FAKE_API_PORT ?? 3101);
// Set E2E_BASE_URL to run the same tests against a server that is already running (the Worker build, a Preview URL).
const external = process.env.E2E_BASE_URL;

// Uses the Google Chrome already installed on the machine (and on GitHub's runners), so no browser is downloaded.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: external ?? `http://127.0.0.1:${PORT}`,
    channel: 'chrome',
    // Only for a machine whose DNS cannot reach a workers.dev address: e.g. "MAP host 104.18.2.35".
    launchOptions: process.env.E2E_HOST_RESOLVER_RULES ? { args: [`--host-resolver-rules=${process.env.E2E_HOST_RESOLVER_RULES}`] } : {},
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    trace: 'retain-on-failure',
  },
  projects: [
    // The pilot audience is on ordinary Android phones: 360 px wide is the reference size (rule G3).
    { name: 'mobile-360', use: { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: external
    ? undefined
    : [
        // The web server asks this instead of the real API, so the jobs page can be tested with known data.
        {
          command: 'node e2e/fake-api.mjs',
          url: `http://127.0.0.1:${FAKE_API_PORT}/v1/public/jobs`,
          env: { FAKE_API_PORT: String(FAKE_API_PORT) },
          reuseExistingServer: !process.env.CI,
        },
        {
          command: `pnpm build && pnpm exec next start -p ${PORT} -H 127.0.0.1`,
          url: `http://127.0.0.1:${PORT}`,
          env: { API_URL: `http://127.0.0.1:${FAKE_API_PORT}` },
          reuseExistingServer: !process.env.CI,
          timeout: 240_000,
        },
      ],
});
