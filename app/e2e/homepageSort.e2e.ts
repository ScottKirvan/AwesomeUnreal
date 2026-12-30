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

test('given a first visit to the homepage, then plugins are sorted by Recently Updated, newest first', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}preview/home/`);
  await expect(page.locator('#sidebar-sort-pill')).toHaveText('Updated ↓');
  await expect(page.locator('#sidebar-sort-list [data-sort-key="updated"]')).toHaveClass(/is-active/);
  await expect(page.locator('#sidebar-sort-list [data-sort-key="popular"]')).not.toHaveClass(/is-active/);
  const pushed = await page
    .locator('#card-grid .card')
    .evaluateAll((cards) => cards.map((c) => Number((c as HTMLElement).dataset.pushed ?? 0)));
  expect(pushed).toEqual([...pushed].sort((a, b) => b - a));
  expect(new URL(page.url()).search).toBe('');
});

test('given the homepage, when Popular is chosen, then the URL records it and reloading keeps it', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}preview/home/`);
  await page.locator('summary', { has: page.locator('#sidebar-sort-pill') }).click();
  await page.locator('#sidebar-sort-list [data-sort-key="popular"]').click();
  await expect(page).toHaveURL(/sort=popular/);
  await page.reload();
  await expect(page.locator('#sidebar-sort-pill')).toHaveText('Popular ↓');
});
