import { defineConfig } from '@playwright/test';
const baseURL = 'http://127.0.0.1:14312';
export default defineConfig({
  testDir: './tests',
  workers: 1,
  use: { baseURL, launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } },
  webServer: {
    cwd: '../..',
    command: 'node --import tsx scripts/studio.ts',
    // The whole browser suite shares one temporary project and editor identity.
    env: { STUDIO_PORT: '14312', API_RATE_LIMIT_PER_MINUTE: '2400' },
    url: baseURL,
    reuseExistingServer: false,
  },
});
