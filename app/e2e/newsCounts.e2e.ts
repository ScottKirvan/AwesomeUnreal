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

test('given the news page, then it shows no heart counts, since nobody can heart news yet', async ({ page }) => {
  await page.goto(`${site.origin}${base}news/`);
  await expect(page.locator('.news-lead')).toBeVisible();
  await expect(page.locator('.news-heart-pill')).toHaveCount(0);
});
