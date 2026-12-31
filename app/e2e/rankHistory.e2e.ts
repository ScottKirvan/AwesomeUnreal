import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { siteResources } from '../src/lib/catalog.js';
import { computeDevRanks, computePluginPopularityRanks, rankReferenceTime } from '../src/lib/devRank.js';
import type { CatalogOutput } from '../src/lib/types.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const OWNER = 'remremremre';
const RESOURCE = 'remremremre-remabilityutility-1fd781';
const DAY = 86_400_000;

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const devHistory = (points: Array<[rank: number, daysAgo: number]>) => ({
  ok: true,
  owner: OWNER,
  history: points.map(([rank, daysAgo]) => ({ devRank: rank, score: 1, recordedAt: Date.now() - daysAgo * DAY })),
});

const pluginHistory = (points: Array<[rank: number, daysAgo: number]>) => ({
  ok: true,
  id: RESOURCE,
  history: points.map(([rank, daysAgo]) => ({ popularityRank: rank, score: 1, stars: 4, recordedAt: Date.now() - daysAgo * DAY })),
});

async function stub(page: Page, pattern: string, answer: (route: Route) => Promise<void>) {
  await page.route(`**${base}api/${pattern}*`, answer);
}

const json = (body: unknown, status = 200) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

test.describe('given the catalog the site was built from and the load of that catalog', () => {
  const catalog = JSON.parse(readFileSync(path.join(publicDir, 'catalog.json'), 'utf8')) as CatalogOutput;
  // What the loader hands the history planners (siteRecords in worker/scripts/load-catalog.mjs
  // keeps rejected ones), ranked as planDevRankHistoryStatements and planPluginRankHistoryStatements do.
  const records = siteResources(catalog.resources, { includeRejected: true });
  const rankedAt = rankReferenceTime(catalog);

  test('then every member page shows the DEVmeter rank the history records', async ({ page }) => {
    const recorded = computeDevRanks(records, rankedAt);
    expect(recorded.length).toBeGreaterThan(0);
    for (const { ownerSlug, devRank } of recorded) {
      await page.goto(`${site.origin}${base}members/${ownerSlug}/`);
      await expect(page.locator('#mpv-devmeter-badge')).toContainText(`DEVmeter #${devRank}`);
      await expect(page.locator('#mpv-devmeter-badge')).toHaveAttribute('title', `DEVmeter #${devRank} of ${recorded.length}`);
      await expect(page.locator('#devmeter-history [data-stat="current"]')).toContainText(`#${devRank} of ${recorded.length}`);
    }
  });

  test('then every resource page shows the popularity rank the history records', async ({ page }) => {
    const recorded = computePluginPopularityRanks(records, rankedAt);
    expect(recorded.length).toBeGreaterThan(0);
    for (const { resourceId, popularityRank } of recorded) {
      await page.goto(`${site.origin}${base}resources/${resourceId}/`);
      await expect(page.locator('#popularity-rank-badge')).toContainText(`Popularity #${popularityRank}`);
      await expect(page.locator('#popularity-rank-badge')).toHaveAttribute('title', `Popularity #${popularityRank} of ${recorded.length}`);
      await expect(page.locator('#popularity-history [data-stat="current"]')).toContainText(`#${popularityRank} of ${recorded.length}`);
    }
  });
});

test.describe('member page DEVmeter history', () => {
  const card = (page: Page) => page.locator('#devmeter-history');
  const badgeTrend = (page: Page) => page.locator('#mpv-devmeter-trend');

  test('given a rank that improved in the last 30 days, then the badge shows a green up arrow and the card charts it', async ({ page }) => {
    await stub(page, 'devrank-history', json(devHistory([[3, 60], [4, 40], [1, 2]])));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(page.locator('#mpv-devmeter-badge')).toContainText('DEVmeter #1');
    await expect(badgeTrend(page)).toBeVisible();
    await expect(badgeTrend(page).locator('[data-trend-icon="up"]')).toBeVisible();
    await expect(badgeTrend(page).locator('[data-trend-icon="down"]')).toBeHidden();
    await expect(badgeTrend(page).locator('[data-trend-places]')).toHaveText('3');
    await expect(badgeTrend(page)).toHaveAttribute('title', /^Up 3 places since /);
    const upColor = await badgeTrend(page).locator('[data-trend-icon="up"]').evaluate((el) => getComputedStyle(el).color);
    expect(upColor).toBe('rgb(22, 163, 74)');

    await expect(card(page)).toHaveAttribute('data-state', 'history');
    await expect(card(page).locator('[data-stat="best"]')).toHaveText('#1');
    await expect(card(page).locator('[data-stat="worst"]')).toHaveText('#4');
    await expect(card(page).locator('[data-stat="since"]')).not.toHaveText('—');
    await expect(card(page).locator('#devmeter-history-trend [data-trend-places]')).toHaveText('3');
    const chart = card(page).locator('[data-rank-chart]');
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAttribute('aria-label', /#3 on .*#1 now/);
    await expect(chart.locator('.rank-line')).toHaveCount(1);
    await expect(chart.locator('.rank-point')).toHaveCount(4);
    await expect(chart.locator('.rank-axis-title')).toHaveText(['Date', 'Rank']);
    await expect(chart.locator('.rank-tick-y').first()).toHaveText('#1');
    await expect(card(page).locator('[data-rank-status]')).toBeHidden();
  });

  test('given no history yet, then the badge has no trend and the card says so, keeping the current rank', async ({ page }) => {
    await stub(page, 'devrank-history', json(devHistory([])));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'empty');
    await expect(card(page).locator('[data-rank-status]')).toHaveText('No rank history recorded yet.');
    await expect(card(page).locator('[data-rank-chart]')).toBeHidden();
    await expect(badgeTrend(page)).toBeHidden();
    await expect(page.locator('#mpv-devmeter-badge')).toContainText('DEVmeter #1');
    await expect(card(page).locator('[data-stat="current"]')).toContainText('#1');
    await expect(card(page).locator('[data-stat="best"]')).toHaveText('#1');
    await expect(card(page).locator('[data-stat="change-none"]')).toBeVisible();
  });

  test('given a single recorded point at the current rank, then the trend is a neutral dash and the chart is a flat line to now', async ({ page }) => {
    await stub(page, 'devrank-history', json(devHistory([[1, 1]])));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'single');
    await expect(badgeTrend(page).locator('[data-trend-icon="same"]')).toBeVisible();
    await expect(badgeTrend(page).locator('[data-trend-icon="up"]')).toBeHidden();
    await expect(badgeTrend(page).locator('[data-trend-places]')).toHaveText('');
    await expect(badgeTrend(page)).toHaveAttribute('title', /^No change since /);
    await expect(card(page).locator('.rank-point')).toHaveCount(2);
    const ys = await card(page).locator('.rank-point').evaluateAll((els) => els.map((e) => e.getAttribute('cy')));
    expect(new Set(ys).size).toBe(1);
  });

  test('given the API errors, then the card says history is unavailable with a retry, and the badge keeps its rank', async ({ page }) => {
    let calls = 0;
    await stub(page, 'devrank-history', async (route) => {
      calls += 1;
      await (calls === 1 ? json({ ok: false }, 503)(route) : json(devHistory([[2, 10], [1, 1]]))(route));
    });
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'error');
    await expect(card(page).locator('[data-rank-status]')).toHaveText('Rank history is unavailable right now.');
    await expect(card(page).locator('[data-rank-chart]')).toBeHidden();
    await expect(badgeTrend(page)).toBeHidden();
    await expect(page.locator('#mpv-devmeter-badge')).toContainText('DEVmeter #1');

    await card(page).getByRole('button', { name: 'Try again' }).click();
    await expect(card(page)).toHaveAttribute('data-state', 'history');
    await expect(card(page).getByRole('button', { name: 'Try again' })).toBeHidden();
    await expect(badgeTrend(page).locator('[data-trend-icon="up"]')).toBeVisible();
  });

  test('given the device is offline (the request fails), then the card shows the unavailable state', async ({ page }) => {
    await stub(page, 'devrank-history', (route) => route.abort('internetdisconnected'));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'error');
    await expect(page.locator('#mpv-devmeter-badge')).toContainText('DEVmeter #1');
  });

  test('given a slow API, then the card shows it is loading while the badge already has its rank', async ({ page }) => {
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await stub(page, 'devrank-history', async (route) => {
      await released;
      await json(devHistory([[1, 3]]))(route);
    });
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'loading');
    await expect(card(page).locator('[data-rank-status]')).toHaveText('Loading rank history…');
    await expect(page.locator('#mpv-devmeter-badge')).toContainText('DEVmeter #1');
    release();
    await expect(card(page)).toHaveAttribute('data-state', 'single');
  });
});

test.describe('resource page popularity history', () => {
  test('given history, then the new popularity badge shows the trend and the card charts it', async ({ page }) => {
    await stub(page, 'plugin-rank-history', json(pluginHistory([[4, 50], [3, 5]])));
    await page.goto(`${site.origin}${base}resources/${RESOURCE}/`);
    await expect(page.locator('#popularity-rank-badge')).toContainText('Popularity #1');
    const card = page.locator('#popularity-history');
    await expect(card).toHaveAttribute('data-state', 'history');
    await expect(card.getByRole('heading', { name: 'Popularity rank history' })).toBeVisible();
    await expect(card.locator('[data-stat="best"]')).toHaveText('#1');
    await expect(card.locator('[data-stat="worst"]')).toHaveText('#4');
    await expect(card.locator('.rank-point')).toHaveCount(3);
    const trend = page.locator('#popularity-rank-trend');
    await expect(trend.locator('[data-trend-icon="up"]')).toBeVisible();
    await expect(trend.locator('[data-trend-places]')).toHaveText('3');
  });

  test('given a rank number that grew over the window, then the badge arrow is red and points down', async ({ page }) => {
    await stub(page, 'plugin-rank-history', json(pluginHistory([[1, 50]])));
    await page.goto(`${site.origin}${base}resources/example-org-pendingtoolkit-0b8b0f/`);
    await expect(page.locator('#popularity-rank-badge')).toContainText('Popularity #2');
    const trend = page.locator('#popularity-rank-trend');
    await expect(trend.locator('[data-trend-icon="down"]')).toBeVisible();
    await expect(trend.locator('[data-trend-places]')).toHaveText('1');
    await expect(trend).toHaveAttribute('title', /^Down 1 place since /);
    const downColor = await trend.locator('[data-trend-icon="down"]').evaluate((el) => getComputedStyle(el).color);
    expect(downColor).toBe('rgb(239, 68, 68)');
  });
});

test.describe('at phone width', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  for (const [name, pathname, api, body] of [
    ['member', `members/${OWNER}/`, 'devrank-history', devHistory([[3, 60], [4, 40], [1, 2]])],
    ['resource', `resources/${RESOURCE}/`, 'plugin-rank-history', pluginHistory([[3, 60], [1, 2]])],
  ] as const) {
    test(`given the ${name} page with history, then the card fits with no horizontal scroll`, async ({ page }) => {
      await stub(page, api, json(body));
      await page.goto(`${site.origin}${base}${pathname}`);
      const card = page.locator('[data-rank-history]');
      await expect(card).toHaveAttribute('data-state', 'history');
      await card.scrollIntoViewIfNeeded();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const box = await card.locator('.rank-chart-svg').boundingBox();
      const cardBox = await card.boundingBox();
      expect(box && cardBox && box.x + box.width <= cardBox.x + cardBox.width).toBe(true);
    });
  }
});
