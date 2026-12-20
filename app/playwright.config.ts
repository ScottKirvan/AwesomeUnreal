import { defineConfig, devices } from '@playwright/test';

// Runs against an existing `npm run build`; see e2e/staticServer.ts for how dist is served.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
