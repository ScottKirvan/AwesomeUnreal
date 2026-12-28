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

test('given the members list, then every person uses the top-row card with plugin thumbnails', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}members/`);
  const listCards = page.locator('#members-grid .member-card');
  expect(await listCards.count()).toBeGreaterThan(1);
  await expect(page.locator('#members-grid .member-plugin-pill')).toHaveCount(0);
  const maintainer = listCards.filter({ hasText: '@RemRemRemRe' });
  await expect(maintainer.locator('.mini-plugin-thumb')).toHaveCount(1);
  await expect(maintainer.locator('.mini-plugin-thumb')).toHaveAttribute('title', 'RemAbilityUtility');
  const featured = page.locator('.featured-members-grid > article').first();
  expect(await featured.getAttribute('class')).toContain('featured-member-card');
  expect(await listCards.first().getAttribute('class')).toContain('featured-member-card');
});

test('given the members list, when it is searched, then only matching cards stay visible', async ({ page }) => {
  await page.goto(`${site.origin}${base}members/`);
  await page.fill('#member-search-input', 'remremremre');
  await expect(page.locator('#members-grid .member-card:visible')).toHaveCount(1);
  await expect(page.locator('#members-grid .member-card:visible')).toContainText('@RemRemRemRe');
});

test('given an unclaimed maintainer page, then "Unclaimed GitHub Profile" is the only unclaimed badge', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}members/remremremre/`);
  await expect(page.locator('.badge', { hasText: /^Unclaimed GitHub Profile$/ })).toHaveCount(1);
  await expect(page.locator('.badge', { hasText: /^Unclaimed$/ })).toHaveCount(0);
});
