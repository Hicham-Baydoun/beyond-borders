// Playwright smoke suite (NFR-COM-01, KAN-77): every page on Chromium, Firefox and WebKit (Safari's engine),
// plus a 360x740 phone, where no page may scroll sideways (KAN-84).
//
// Run:  npm run e2e            (starts the API and the Vite dev server itself)
//       npm run e2e -- --project=mobile-360
// The API uses a TEST database, never the shared Neon one: E2E_DATABASE_URL, or the local bbtms_test.
import { defineConfig, devices } from '@playwright/test';

const DATABASE_URL = process.env.E2E_DATABASE_URL || 'postgresql://bbtms:bbtms@localhost:5432/bbtms_test';
const phone = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.js',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-360', use: { ...devices['Desktop Chrome'], ...phone } },
    { name: 'mobile-360-webkit', use: { ...devices['Desktop Safari'], ...phone } },
  ],
  webServer: [
    {
      command: 'node src/index.js',
      cwd: '../server',
      url: 'http://localhost:4000/api/v1/health/live',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        // test mode: no rate limits, sessions in memory, emails kept in memory (no Mailpit needed).
        NODE_ENV: 'test',
        DATABASE_URL,
        // Test-only values; real ones live in server/.env and are never needed here.
        SESSION_SECRET: process.env.SESSION_SECRET || 'e2e-only-session-secret-not-used-anywhere',
        ENCRYPTION_KEY: process.env.ENCRYPTION_KEY || '0'.repeat(64),
        ALLOW_CLOCK_CONTROL: 'false',
        SMTP_HOST: 'localhost',
        SMTP_PORT: '1025',
      },
    },
    {
      command: 'npx vite --port 5173 --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
