import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// The functional suite signs in, so unlike the smoke run it needs a Firebase
// web config. These are placeholders: sign-in calls are stubbed in the specs,
// and nothing here can reach a real project.
const [mockApi, site] = base.webServer as Extract<typeof base.webServer, unknown[]>;

export default defineConfig({
  ...base,
  testDir: './tests/functional',
  webServer: [
    mockApi,
    {
      ...site,
      env: {
        ...site.env,
        NEXT_PUBLIC_FIREBASE_API_KEY: 'test-placeholder',
        NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'demo-gz.example.invalid',
        NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-gz',
        NEXT_PUBLIC_FIREBASE_APP_ID: '1:000000000000:web:test',
      },
    },
  ],
});
