import { defineConfig, devices } from '@playwright/test';

const MOCK_API = 'http://127.0.0.1:4010';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: [
    // Fixture API (tests/support/mock-api.mjs). Listed first so it is up before the site builds.
    {
      command: 'node tests/support/mock-api.mjs',
      url: `${MOCK_API}/health`,
      reuseExistingServer: !process.env.CI,
    },
    {
      // CI tests the production build; locally the dev server starts faster.
      command: process.env.CI ? 'npm run build && npm run start' : 'npm run dev',
      url: 'http://127.0.0.1:3000',
      // Never reuse a server already on :3000: it may be pointed at a real API.
      reuseExistingServer: false,
      timeout: 300_000,
      // These override .env.local and the CI env. No Firebase on purpose: the public
      // pages must render without it, and tests must never reach a real project.
      env: {
        NEXT_PUBLIC_API_URL: MOCK_API,
        NEXT_PUBLIC_SENTRY_DSN: '',
        NEXT_PUBLIC_FIREBASE_API_KEY: '',
        NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: '',
        NEXT_PUBLIC_FIREBASE_PROJECT_ID: '',
        NEXT_PUBLIC_FIREBASE_APP_ID: '',
      },
    },
  ],
});
