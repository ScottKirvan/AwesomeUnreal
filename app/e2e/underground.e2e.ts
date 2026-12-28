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

test('given the built site, when the Underground page opens, then every change is listed newest first', async ({ page }) => {
  await page.goto(`${site.origin}${base}underground/`);
  const entries = page.locator('.ug-entry');
  expect(await entries.count()).toBeGreaterThan(2);
  const times = (await entries.evaluateAll((els) => els.map((el) => el.getAttribute('data-at') ?? ''))).map(
    (at) => Date.parse(at),
  );
  expect(times).toEqual([...times].sort((a, b) => b - a));
  await expect(page.locator('.ug-entry[data-kind="site"]').first().locator('.ug-bar')).toContainText(
    'Site Update | AwesomeUnreal',
  );
  await expect(page.locator('.ug-entry[data-kind="news"]').first()).toBeVisible();
});

test('given the Underground page, when a type filter is chosen, then only that type is shown', async ({ page }) => {
  await page.goto(`${site.origin}${base}underground/`);
  await page.click('.ug-filter[data-ug-filter="site"]');
  const visibleKinds = await page
    .locator('.ug-entry:visible')
    .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute('data-kind')))]);
  expect(visibleKinds).toEqual(['site']);
  await page.click('.ug-filter[data-ug-filter="all"]');
  expect(await page.locator('.ug-entry:visible').count()).toBe(await page.locator('.ug-entry').count());
});

test('given any page, when the menu is opened, then it links to the Underground page', async ({ page }) => {
  await page.goto(`${site.origin}${base}`);
  await page.click('#hamburger-btn');
  await page.click('#header-menu >> text=Underground');
  await expect(page).toHaveURL(new RegExp(`${base}underground/$`));
});

test('given a site update with more than three lines, when "more…" is clicked, then the rest of its lines appear', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}underground/`);
  const entry = page.locator('.ug-entry[data-kind="site"]').filter({ has: page.locator('.ug-more') }).first();
  const total = await entry.locator('.ug-lines li').count();
  expect(total).toBeGreaterThan(3);
  await expect(entry.locator('.ug-lines li:visible')).toHaveCount(3);
  await entry.locator('.ug-more').click();
  await expect(entry.locator('.ug-lines li:visible')).toHaveCount(total);
  await expect(entry.locator('.ug-more')).toHaveText('less');
  await entry.locator('.ug-more').click();
  await expect(entry.locator('.ug-lines li:visible')).toHaveCount(3);
});

test('given entries of three lines or fewer, then none has a "more…" button', async ({ page }) => {
  await page.goto(`${site.origin}${base}underground/`);
  const counts = await page.locator('.ug-entry').evaluateAll((entries) =>
    entries.map((e) => ({
      lines: e.querySelectorAll('.ug-lines li, .ug-body > p:not(.ug-posted)').length,
      more: e.querySelectorAll('.ug-more').length,
    })),
  );
  expect(counts.filter((c) => c.lines <= 3 && c.more > 0)).toEqual([]);
  expect(counts.filter((c) => c.lines > 3 && c.more !== 1)).toEqual([]);
});
