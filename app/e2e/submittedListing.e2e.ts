import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { CatalogOutput } from '../src/lib/types.js';
import { categoryFeedPath } from '../src/lib/generators.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

// The build CI makes from the committed fixture catalog, which holds a submission autoQA
// published (worker/test/fixtures/listed-submissions.json, as enrichment merges it).
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };
const catalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;
const submitted = catalog.resources.find((r) => r.submission);

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test('given the built catalog, then it holds the published submission, marked as staging', () => {
  expect(submitted, 'the build has no submitted listing; build it from the fixture catalog').toBeDefined();
  expect(submitted?.isStaging).toBe(true);
});

test('given the catalog page, then the published submission has a card with the Staging badge', async ({ page }) => {
  await page.goto(`${site.origin}${base}preview/home/`);
  const card = page.locator(`#card-grid .card:has(a.card-title[href$="/resources/${submitted!.id}/"])`);
  await expect(card).toBeVisible();
  await expect(card.locator('.badge', { hasText: 'Staging' })).toBeVisible();
});

for (const [name, search] of [
  ['a search for its name', `?q=${encodeURIComponent(submitted?.name.toLowerCase() ?? '')}`],
  ['its category filter', `?category=${submitted?.categorySlug ?? ''}`],
]) {
  test(`given ${name}, then the published submission is shown`, async ({ page }) => {
    await page.goto(`${site.origin}${base}${search}`);
    await expect(page.locator(`#home-catalog-grid .card:has(a.card-title[href$="/resources/${submitted!.id}/"])`)).toBeVisible();
  });
}

test('given a search that excludes it, then it is hidden', async ({ page }) => {
  await page.goto(`${site.origin}${base}?q=remabilityutility`);
  await expect(page.locator(`#home-catalog-grid .card:has(a.card-title[href$="/resources/${submitted!.id}/"])`)).toBeHidden();
});

test('given its resource page, then it shows the listing with the Staging badge and autoQA\'s code review', async ({ page }) => {
  const response = await page.goto(`${site.origin}${base}resources/${submitted!.id}/`);
  expect(response?.status()).toBe(200);
  await expect(page.locator('h1')).toContainText(submitted!.name);
  await expect(page.locator('.badge', { hasText: 'Staging / Test' })).toBeVisible();
  await expect(page.locator('.cr-periodic-chit')).toContainText(`${submitted!.codeReview!.overallScore}/100`);
});

// llms.txt lists categories with their counts, not resources, so it counts the listing as
// it counts a README listing; the category feed it links to lists it.
test('given llms.txt and its category feed, then it is counted and listed', async ({ request }) => {
  const llms = await (await request.get(`${site.origin}${base}llms.txt`)).text();
  const inCategory = catalog.resources.filter((r) => r.categorySlug === submitted!.categorySlug).length;
  expect(llms).toContain(`- Total Resources: ${catalog.resources.length}`);
  expect(llms).toMatch(new RegExp(`\\(${inCategory}\\): \\S+/${categoryFeedPath(submitted!.categorySlug)}`));
  const feed = await (await request.get(`${site.origin}${base}${categoryFeedPath(submitted!.categorySlug)}`)).text();
  expect(feed).toContain(`<guid isPermaLink="false">${submitted!.id}</guid>`);
});
