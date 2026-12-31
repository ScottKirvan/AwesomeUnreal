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

test('given the homepage with no community activity, then its cards show no counts and no review cards', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}`);
  const counts = page.locator('.upvote-count, .comments-count, .impressions-count');
  expect(await counts.count()).toBeGreaterThan(0);
  expect((await counts.allTextContents()).filter((text) => text.trim() !== '')).toEqual([]);
  await expect(page.locator('body')).not.toContainText(/sample review/i);
});

test('given no community stacks, then the homepage shows no stacks row and no invented stacks', async ({ page }) => {
  await page.goto(`${site.origin}${base}`);
  await expect(page.locator('section[data-row-id="stacks"]')).toBeHidden();
  await expect(page.locator('section[data-row-id="stacks"] .feed-card')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/UE5 Gameplay & AI Starter|sandboxen\.bsky\.social/);
});
