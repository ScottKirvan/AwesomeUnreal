import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const pluginId = 'remremremre-remabilityutility-1fd781';

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test('given the site, then there is no admin PAT Settings page', async ({ page }) => {
  const response = await page.goto(`${site.origin}${base}settings/`);
  expect(response?.status()).toBe(404);
});

test('given any page, then neither the menu nor the footer links to Settings', async ({ page }) => {
  await page.goto(`${site.origin}${base}`);
  await expect(page.locator('#header-menu a', { hasText: 'Settings' })).toHaveCount(0);
  await expect(page.locator('footer a', { hasText: 'Settings' })).toHaveCount(0);
});

test('given a browser that saved an admin PAT before, when a page loads, then the PAT is deleted and no admin controls appear', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('awesomeue_gh_pat', 'github_pat_old'));
  await page.goto(`${site.origin}${base}resources/${pluginId}/`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('awesomeue_gh_pat'))).toBeNull();
  await expect(page.locator('#admin-refresh-btn')).toHaveCount(0);
  await expect(page.locator('#admin-code-review-btn')).toHaveCount(0);
  await expect(page.locator('#auth-nav-link')).toHaveText('Login');
});
