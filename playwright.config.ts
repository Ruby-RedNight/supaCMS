import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4311', viewport: { width: 1440, height: 1100 },
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: { command: 'npm run demo', url: 'http://127.0.0.1:4311', reuseExistingServer: !process.env.CI, timeout: 30000 },
});
