import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { CommunityStackItem } from '../src/lib/communityCollections.js';
import { expect, test } from './pageErrors.js';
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

const pluginId = 'remremremre-remabilityutility-1fd781';

function recentReview(overrides: Record<string, unknown>) {
  return {
    atUri: 'at://did:plc:a/org.awesomeunreal.review/1',
    authorDid: 'did:plc:a',
    authorHandle: 'alice.bsky.social',
    authorDisplayName: 'Alice',
    authorAvatarUrl: null,
    authorGithubLogin: null,
    subjectUrl: 'https://github.com/RemRemRemRe/RemAbilityUtility',
    rating: 4,
    title: '<img src=x onerror="window.__injected=1">',
    body: 'Works fine in 5.6.',
    ueVersion: '5.6',
    compatStatus: 'needs-patch',
    platform: 'Win64',
    createdAt: '2026-12-20T10:00:00Z',
    resource: { id: pluginId, name: 'RemAbilityUtility', category: 'Ability System', categoryGroupSlug: null, imageUrl: null },
    ...overrides,
  };
}

test("given recent reviews, then a listed plugin's review joins the mixed feed as a card and an unlisted subject's does not", async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname.endsWith('/api/reviews') && url.searchParams.has('recent'),
    (route) =>
      route.fulfill({
        json: {
          ok: true,
          reviews: [
            recentReview({}),
            recentReview({ atUri: 'at://did:plc:b/org.awesomeunreal.review/2', subjectUrl: 'https://example.com/x', resource: null }),
          ],
        },
      }),
  );
  await page.goto(`${site.origin}${base}`);

  const strip = page.locator('section[data-row-id="mixed-feed"] .feed-strip');
  const card = strip.locator('.feed-card--review');
  await expect(card).toHaveCount(1);
  await expect(strip.locator('.feed-card').nth(1)).toHaveAttribute('data-card-kind', 'review');
  await expect(card).toContainText('@alice.bsky.social reviewed RemAbilityUtility');
  await expect(card).toContainText('<img src=x onerror="window.__injected=1">');
  await expect(card.locator('.badge-stars')).toHaveText('★★★★');
  await expect(card).toContainText('UE 5.6 needs-patch');
  await expect(card.locator('.author-monogram')).toHaveText('A');
  await expect(card.locator('a.feed-card-body')).toHaveAttribute('href', `${base}resources/${pluginId}/#community-reviews`);
  expect(
    await card.evaluate((el) => [(el as HTMLElement).style.gridColumnEnd, (el as HTMLElement).style.gridRowEnd]),
  ).toEqual(['span 2', 'span 1']);
  expect(await page.evaluate(() => (window as unknown as { __injected?: number }).__injected)).toBeUndefined();
  expect(await strip.innerHTML()).not.toContain('__REVIEW_');
});

test('given a plugin whose catalog version is the label UE5, then its homepage card badge says UE once', async ({ page }) => {
  await page.goto(`${site.origin}${base}`);

  // RemAbilityUtility lists only "UE5" in the fixture catalog.
  const card = page.locator('.feed-card', { hasText: 'RemAbilityUtility' }).first();
  await expect(card.locator('.feed-card-badges .badge', { hasText: 'UE' })).toHaveText(['UE5']);
});

test('given a recent review tested on "UE5", then its compatibility badge says UE once', async ({ page }) => {
  await page.route(
    (url) => url.pathname.endsWith('/api/reviews') && url.searchParams.has('recent'),
    (route) => route.fulfill({ json: { ok: true, reviews: [recentReview({ ueVersion: 'UE5' })] } }),
  );
  await page.goto(`${site.origin}${base}`);

  const card = page.locator('section[data-row-id="mixed-feed"] .feed-card--review');
  await expect(card.locator('.feed-card-badges .badge:not(.badge-stars)')).toHaveText('UE5 needs-patch');
});

test('given a community stack targeting "UE5", then its homepage card says UE once', async ({ page }) => {
  const stack: CommunityStackItem = {
    atUri: 'at://did:plc:a/org.awesomeunreal.stack/1',
    authorDid: 'did:plc:a',
    authorHandle: 'alice.bsky.social',
    authorDisplayName: 'Alice',
    authorAvatarUrl: null,
    authorGithubLogin: null,
    name: 'Ability kit',
    description: null,
    targetUeVersion: 'UE5',
    items: [{ subjectUrl: 'https://github.com/RemRemRemRe/RemAbilityUtility' }],
    isPublic: true,
    createdAt: '2026-12-20T10:00:00Z',
  };
  await page.route(
    (url) => url.pathname.endsWith('/api/stacks'),
    (route) => route.fulfill({ json: { ok: true, stacks: [stack] } }),
  );
  await page.goto(`${site.origin}${base}`);

  await expect(page.locator('section[data-row-id="stacks"] .feed-card--stack .feed-card-meta')).toHaveText('1 plugin · UE5+');
});
