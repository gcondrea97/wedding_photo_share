import { defineConfig } from '@playwright/test';

const port = 4173;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
  },
  webServer: {
    command: 'npm start',
    env: { ADMIN_EMAILS: '', GOOGLE_REDIRECT_URI: '', PORT: String(port), NODE_ENV: 'test', EVENT_TOKEN: 'browser-test-only', WEDDING_DATE: '2099-01-01' },
    url: `${baseURL}/api/health`,
  },
});
