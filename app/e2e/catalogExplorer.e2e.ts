import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };

const explorerPath = `${base}explore/`;

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test.use({ viewport: { width: 1280, height: 900 } });

test('given the Catalog Explorer route, then it shows the catalog cards', async ({ page }) => {
  const response = await page.goto(`${site.origin}${explorerPath}`);
  expect(response?.status()).toBe(200);
  await expect(page.locator('#card-grid .card').first()).toBeVisible();
});

test('given the header menu, when Catalog Explorer is chosen, then the Catalog Explorer opens', async ({ page }) => {
  await page.goto(`${site.origin}${base}news/`);
  await page.locator('#hamburger-btn').click();
  await page.locator('#header-menu').getByRole('link', { name: 'Catalog Explorer' }).click();
  await expect(page).toHaveURL(`${site.origin}${explorerPath}`);
  await expect(page.locator('#card-grid .card').first()).toBeVisible();
});

test('given a page without the catalog, when the header search is sent, then the Catalog Explorer opens with the query', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}news/`);
  await page.locator('#search-toggle-btn').click();
  await page.locator('#header-search-input').fill('blue print');
  await page.locator('#header-search-input').press('Enter');
  await expect(page).toHaveURL(`${site.origin}${explorerPath}?q=blue%20print`);
  await expect(page.locator('#card-grid')).toBeAttached();
});

test('given a page without the catalog, when an empty header search is sent, then the Catalog Explorer opens', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}news/`);
  await page.locator('#search-toggle-btn').click();
  await page.locator('#header-search-input').press('Enter');
  await expect(page).toHaveURL(`${site.origin}${explorerPath}`);
});

test("given the homepage, when the Spotlight row's View All is chosen, then the Catalog Explorer opens", async ({ page }) => {
  await page.goto(`${site.origin}${base}`);
  await page.locator('section[data-row-id="spotlight"] .row-head a.row-action').click();
  await expect(page).toHaveURL(`${site.origin}${explorerPath}`);
  await expect(page.locator('#card-grid .card').first()).toBeVisible();
});
