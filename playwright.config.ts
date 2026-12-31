// End-to-end tests (#421). They build the app and run it in self-host mode against a local, throwaway MongoDB.

import { readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { E2E_DB, E2E_MONGODB_URI } from './e2e/database';

const PORT = 3100;
const STUB_PORT = 3101;

/** Every variable the app knows is set to empty first, so a developer's `.env.local` (real keys, a shared database) is never used. */
const blanked = Object.fromEntries(
  [...readFileSync('.env.local.example', 'utf8').matchAll(/^[#\s]*([A-Z][A-Z0-9_]+)=/gm)].map((m) => [m[1], ''])
);

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './e2e/global-setup.ts',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // Stands in for the fundamentals data service (e2e/fundamentals-stub.mjs).
      command: 'node e2e/fundamentals-stub.mjs',
      url: `http://127.0.0.1:${STUB_PORT}/health`,
      reuseExistingServer: false,
      env: { STUB_PORT: String(STUB_PORT) },
    },
    {
      command: `npm run build && npm run start -- -p ${PORT}`,
      url: `http://localhost:${PORT}/portfolio/cash`,
      reuseExistingServer: false,
      timeout: 300_000,
      env: { ...blanked, MONGODB_URI: E2E_MONGODB_URI, MONGODB_DB: E2E_DB, FUNDAMENTALS_API_URL: `http://127.0.0.1:${STUB_PORT}`, ADVISOR_MODE: 'enabled', LOCAL_AI_SCHEDULE: 'off' },
    },
  ],
});
