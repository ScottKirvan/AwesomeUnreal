import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test('given a maintainer page, then it has no Badges card', async ({ page }) => {
  await page.goto(`${site.origin}${base}members/remremremre/`);
  await expect(page.getByRole('heading', { name: 'Maintained' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Badges' })).toHaveCount(0);
  await expect(page.locator('.badge-tile')).toHaveCount(0);
});

test('given an unclaimed maintainer page, then "Unclaimed GitHub Profile" is the only unclaimed badge', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}members/remremremre/`);
  await expect(page.locator('.badge', { hasText: /^Unclaimed GitHub Profile$/ })).toHaveCount(1);
  await expect(page.locator('.badge', { hasText: /^Unclaimed$/ })).toHaveCount(0);
});
