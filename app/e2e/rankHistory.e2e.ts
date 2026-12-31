import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { siteResources } from '../src/lib/catalog.js';
import { computeDevRanks, computePluginPopularityRanks, rankReferenceTime } from '../src/lib/devRank.js';
import type { CatalogOutput } from '../src/lib/types.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const HOUR = 3_600_000;

// Ranks as the built pages show them, from the shared calculations on the built catalog, so
// the stubbed histories below are relative to whatever rank each page has.
const builtCatalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;
const shownResources = siteResources(builtCatalog.resources);
const devRanks = computeDevRanks(shownResources, rankReferenceTime(builtCatalog));
const pluginRanks = computePluginPopularityRanks(shownResources, rankReferenceTime(builtCatalog));
const { ownerSlug: OWNER, devRank: R } = devRanks[0];
const { resourceId: RESOURCE, popularityRank: P } = pluginRanks[0];
// A worsened rank needs a better rank to have come from.
const { resourceId: LOWER_RESOURCE, popularityRank: Q } = pluginRanks[pluginRanks.length - 1];

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const devHistory = (points: Array<[rank: number, hoursAgo: number]>) => ({
  ok: true,
  owner: OWNER,
  history: points.map(([rank, hoursAgo]) => ({ devRank: rank, score: 1, recordedAt: Date.now() - hoursAgo * HOUR })),
});

const pluginHistory = (points: Array<[rank: number, hoursAgo: number]>, id = RESOURCE) => ({
  ok: true,
  id,
  history: points.map(([rank, hoursAgo]) => ({ popularityRank: rank, score: 1, stars: 4, recordedAt: Date.now() - hoursAgo * HOUR })),
});

async function stub(page: Page, pattern: string, answer: (route: Route) => Promise<void>) {
  await page.route(`**${base}api/${pattern}*`, answer);
}

const json = (body: unknown, status = 200) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

test.describe('given the catalog the site was built from and the load of that catalog', () => {
  const catalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;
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

  test('given a rank that improved 2 hours ago, within the last 24 hours, then the badge shows a green up arrow and the card charts it', async ({ page }) => {
    await stub(page, 'devrank-history', json(devHistory([[R + 2, 72], [R + 3, 48], [R, 2]])));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(page.locator('#mpv-devmeter-badge')).toContainText(`DEVmeter #${R}`);
    await expect(badgeTrend(page)).toBeVisible();
    await expect(badgeTrend(page).locator('[data-trend-icon="up"]')).toBeVisible();
    await expect(badgeTrend(page).locator('[data-trend-icon="down"]')).toBeHidden();
    await expect(badgeTrend(page).locator('[data-trend-places]')).toHaveText('3');
    await expect(badgeTrend(page)).toHaveAttribute('title', /^Up 3 places since \w{3} \d{1,2}, \d{1,2}:\d{2}/);
    await expect(badgeTrend(page).locator('[data-trend-label]')).toHaveText(/^Up 3 places since /);
    const upColor = await badgeTrend(page).locator('[data-trend-icon="up"]').evaluate((el) => getComputedStyle(el).color);
    expect(upColor).toBe('rgb(22, 163, 74)');

    await expect(card(page)).toHaveAttribute('data-state', 'history');
    await expect(card(page).locator('[data-stat="best"]')).toHaveText(`#${R}`);
    await expect(card(page).locator('[data-stat="worst"]')).toHaveText(`#${R + 3}`);
    await expect(card(page).locator('[data-stat="since"]')).not.toHaveText('—');
    await expect(card(page).locator('#devmeter-history-trend [data-trend-places]')).toHaveText('3');
    const chart = card(page).locator('[data-rank-chart]');
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAttribute('aria-label', new RegExp(`#${R + 2} on .*#${R} now`));
    await expect(chart.locator('.rank-line')).toHaveCount(1);
    await expect(chart.locator('.rank-point')).toHaveCount(4);
    await expect(chart.locator('.rank-axis-title')).toHaveText(['Date', 'Rank']);
    await expect(chart.locator('.rank-tick-y').first()).toHaveText(`#${R}`);
    await expect(card(page).locator('[data-rank-status]')).toBeHidden();
  });

  test('given a rank that changed 2 days ago and not since, then the trend over the last 24 hours is unchanged', async ({ page }) => {
    await stub(page, 'devrank-history', json(devHistory([[R + 3, 72], [R, 48]])));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'history');
    await expect(badgeTrend(page).locator('[data-trend-icon="same"]')).toBeVisible();
    await expect(badgeTrend(page).locator('[data-trend-icon="up"]')).toBeHidden();
    await expect(badgeTrend(page)).toHaveAttribute('title', /^No change since /);
    await expect(card(page).locator('[data-stat="worst"]')).toHaveText(`#${R + 3}`);
  });

  test('then the change stat is labelled for 24 hours', async ({ page }) => {
    await stub(page, 'devrank-history', json(devHistory([])));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page).locator('.rank-stat dt')).toContainText(['24-hour change']);
  });

  test('given no history yet, then the badge has no trend and the card says so, keeping the current rank', async ({ page }) => {
    await stub(page, 'devrank-history', json(devHistory([])));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'empty');
    await expect(card(page).locator('[data-rank-status]')).toHaveText('No rank history recorded yet.');
    await expect(card(page).locator('[data-rank-chart]')).toBeHidden();
    await expect(badgeTrend(page)).toBeHidden();
    await expect(page.locator('#mpv-devmeter-badge')).toContainText(`DEVmeter #${R}`);
    await expect(card(page).locator('[data-stat="current"]')).toContainText(`#${R} of ${devRanks.length}`);
    await expect(card(page).locator('[data-stat="best"]')).toHaveText(`#${R}`);
    await expect(card(page).locator('[data-stat="change-none"]')).toBeVisible();
  });

  test('given a single recorded point at the current rank, then the trend is a neutral dash and the chart is a flat line to now', async ({ page }) => {
    await stub(page, 'devrank-history', json(devHistory([[R, 1]])));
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
      await (calls === 1 ? json({ ok: false }, 503)(route) : json(devHistory([[R + 1, 10], [R, 1]]))(route));
    });
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'error');
    await expect(card(page).locator('[data-rank-status]')).toHaveText('Rank history is unavailable right now.');
    await expect(card(page).locator('[data-rank-chart]')).toBeHidden();
    await expect(badgeTrend(page)).toBeHidden();
    await expect(page.locator('#mpv-devmeter-badge')).toContainText(`DEVmeter #${R}`);

    await card(page).getByRole('button', { name: 'Try again' }).click();
    await expect(card(page)).toHaveAttribute('data-state', 'history');
    await expect(card(page).getByRole('button', { name: 'Try again' })).toBeHidden();
    await expect(badgeTrend(page).locator('[data-trend-icon="up"]')).toBeVisible();
  });

  test('given the device is offline (the request fails), then the card shows the unavailable state', async ({ page }) => {
    await stub(page, 'devrank-history', (route) => route.abort('internetdisconnected'));
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'error');
    await expect(page.locator('#mpv-devmeter-badge')).toContainText(`DEVmeter #${R}`);
  });

  test('given a slow API, then the card shows it is loading while the badge already has its rank', async ({ page }) => {
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await stub(page, 'devrank-history', async (route) => {
      await released;
      await json(devHistory([[R, 3]]))(route);
    });
    await page.goto(`${site.origin}${base}members/${OWNER}/`);
    await expect(card(page)).toHaveAttribute('data-state', 'loading');
    await expect(card(page).locator('[data-rank-status]')).toHaveText('Loading rank history…');
    await expect(page.locator('#mpv-devmeter-badge')).toContainText(`DEVmeter #${R}`);
    release();
    await expect(card(page)).toHaveAttribute('data-state', 'single');
  });
});

test.describe('resource page popularity history', () => {
  test('given history, then the new popularity badge shows the trend and the card charts it', async ({ page }) => {
    await stub(page, 'plugin-rank-history', json(pluginHistory([[P + 3, 50], [P + 2, 5]])));
    await page.goto(`${site.origin}${base}resources/${RESOURCE}/`);
    await expect(page.locator('#popularity-rank-badge')).toContainText(`Popularity #${P}`);
    const card = page.locator('#popularity-history');
    await expect(card).toHaveAttribute('data-state', 'history');
    await expect(card.getByRole('heading', { name: 'Popularity rank history' })).toBeVisible();
    await expect(card.locator('[data-stat="best"]')).toHaveText(`#${P}`);
    await expect(card.locator('[data-stat="worst"]')).toHaveText(`#${P + 3}`);
    await expect(card.locator('.rank-point')).toHaveCount(3);
    const trend = page.locator('#popularity-rank-trend');
    await expect(trend.locator('[data-trend-icon="up"]')).toBeVisible();
    await expect(trend.locator('[data-trend-places]')).toHaveText('3');
  });

  test('given a rank number that grew over the window, then the badge arrow is red and points down', async ({ page }) => {
    expect(Q).toBeGreaterThan(1);
    await stub(page, 'plugin-rank-history', json(pluginHistory([[Q - 1, 50]], LOWER_RESOURCE)));
    await page.goto(`${site.origin}${base}resources/${LOWER_RESOURCE}/`);
    await expect(page.locator('#popularity-rank-badge')).toContainText(`Popularity #${Q}`);
    const trend = page.locator('#popularity-rank-trend');
    await expect(trend.locator('[data-trend-icon="down"]')).toBeVisible();
    await expect(trend.locator('[data-trend-places]')).toHaveText('1');
    await expect(trend).toHaveAttribute('title', /^Down 1 place since \w{3} \d{1,2}, \d{1,2}:\d{2}/);
    const downColor = await trend.locator('[data-trend-icon="down"]').evaluate((el) => getComputedStyle(el).color);
    expect(downColor).toBe('rgb(239, 68, 68)');
  });
});

test.describe('at phone width', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  for (const [name, pathname, api, body] of [
    ['member', `members/${OWNER}/`, 'devrank-history', devHistory([[R + 2, 72], [R + 3, 48], [R, 2]])],
    ['resource', `resources/${RESOURCE}/`, 'plugin-rank-history', pluginHistory([[P + 2, 60], [P, 2]])],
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
