import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { CANDIDATE_NEWS_FEEDS } from '../src/lib/newsIngestor.js';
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

test('given the About dialog, when Credits is clicked, then every source is credited and the dialog closes again', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}`);
  await page.click('#about-btn');
  await page.click('#about-credits-btn');
  const credits = page.locator('#credits-dialog');
  await expect(credits).toBeVisible();
  for (const name of ['ScottKirvan/awesome-unreal', 'insthync/awesome-unreal', 'GitHub', 'Advanced Graph View']) {
    await expect(credits.getByRole('link', { name, exact: true })).toBeVisible();
  }
  for (const name of new Set(CANDIDATE_NEWS_FEEDS.map((f) => f.name))) {
    await expect(credits.getByRole('link', { name, exact: true })).toBeVisible();
  }
  await page.click('#credits-close-btn');
  await expect(credits).toBeHidden();
  await expect(page.locator('#about-dialog')).toBeVisible();
});
