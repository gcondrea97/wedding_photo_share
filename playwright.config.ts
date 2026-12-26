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
    command: 'node --import ./tests/browser-env.ts dist/server/index.js --serve-client',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    env: { APP_URL: baseURL, PORT: String(port), NODE_ENV: 'test', EVENT_TOKEN: 'browser-test-only' },
    url: `${baseURL}/api/health`,
  },
});
