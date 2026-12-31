import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { siteResources } from '../src/lib/catalog.js';
import { computeDevRanks, rankReferenceTime } from '../src/lib/devRank.js';
import type { CatalogOutput } from '../src/lib/types.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const HOUR = 3_600_000;

const builtCatalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;
const devRanks = computeDevRanks(siteResources(builtCatalog.resources), rankReferenceTime(builtCatalog));
const TOTAL = devRanks.length;
const SELF = devRanks[0];
const OTHER = devRanks[devRanks.length - 1];

const SELF_DID = 'did:plc:self';
const OTHER_DID = 'did:plc:other';
const UNLINKED_DID = 'did:plc:unlinked';

let site: StaticServer;

test.use({ serviceWorkers: 'block', timezoneId: 'UTC', locale: 'en-US' });

test.beforeAll(async () => {
  expect(TOTAL).toBeGreaterThan(1);
  expect(SELF.ownerSlug).not.toBe(OTHER.ownerSlug);
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

const githubLink = (login: string) => ({ githubUserId: '1', githubLogin: login, verifiedAt: '2026-12-01T00:00:00.000Z' });

const member = (did: string, githubLogin: string | null) => ({
  did,
  handle: `${did.split(':').pop()}.test`,
  displayName: null,
  bio: null,
  avatarUrl: null,
  bannerUrl: null,
  websiteUrl: null,
  ueVersions: [],
  platforms: [],
  githubLogin,
  isMaintainer: false,
  updatedAt: null,
});

const MEMBERS = [member(SELF_DID, SELF.ownerSlug), member(OTHER_DID, OTHER.ownerSlug), member(UNLINKED_DID, null)];

interface Api {
  me: unknown;
  /** Rank histories by lower-case owner slug; the requested owners are recorded. */
  histories: Record<string, Array<[rank: number, hoursAgo: number]>>;
  historyRequests: string[];
}

async function stubApi(page: Page, api: Api) {
  await page.route(`**${base}api/**`, async (route: Route) => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.slice(base.length + 'api/'.length);
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (endpoint === 'me') return json(api.me);
    if (endpoint === 'members') return json({ members: MEMBERS });
    if (endpoint === 'devrank-history') {
      const owner = url.searchParams.get('owner') ?? '';
      api.historyRequests.push(owner);
      const points = api.histories[owner] ?? [];
      return json({
        ok: true,
        owner,
        history: points.map(([rank, hoursAgo]) => ({ devRank: rank, score: 1, recordedAt: Date.now() - hoursAgo * HOUR })),
      });
    }
    return json({ ok: false }, 404);
  });
}

const signedIn = (login: string | null) => ({
  authenticated: true,
  user: { did: SELF_DID, handle: 'self.test', githubLink: login ? githubLink(login) : null, roles: [] },
});

const badge = (page: Page) => page.locator('#mpv-devmeter-badge');
const badgeTrend = (page: Page) => page.locator('#mpv-devmeter-trend');
const card = (page: Page) => page.locator('#devmeter-history');

test.describe('/profile/ DEVmeter rank', () => {
  test('given a signed-in member whose linked GitHub login is ranked, then the profile shows its badge, 24-hour trend and history card', async ({ page }) => {
    const api: Api = {
      me: signedIn(SELF.ownerSlug),
      histories: { [SELF.ownerSlug]: [[SELF.devRank + 2, 72], [SELF.devRank + 3, 48], [SELF.devRank, 2]] },
      historyRequests: [],
    };
    await stubApi(page, api);
    await page.goto(`${site.origin}${base}profile/`);

    await expect(badge(page)).toBeVisible();
    await expect(badge(page)).toContainText(`DEVmeter #${SELF.devRank}`);
    await expect(badge(page)).toHaveAttribute('title', `DEVmeter #${SELF.devRank} of ${TOTAL}`);
    await expect(badgeTrend(page).locator('[data-trend-icon="up"]')).toBeVisible();
    await expect(badgeTrend(page).locator('[data-trend-places]')).toHaveText('3');

    await expect(card(page)).toBeVisible();
    await expect(card(page)).toHaveAttribute('data-state', 'history');
    await expect(card(page).locator('[data-stat="current"]')).toHaveText(`#${SELF.devRank} of ${TOTAL}`);
    await expect(card(page).locator('[data-stat="best"]')).toHaveText(`#${SELF.devRank}`);
    await expect(card(page).locator('[data-stat="worst"]')).toHaveText(`#${SELF.devRank + 3}`);
    await expect(card(page).locator('#devmeter-history-trend [data-trend-places]')).toHaveText('3');
    await expect(card(page).locator('[data-rank-chart] .rank-point')).toHaveCount(4);
    expect(api.historyRequests).toEqual([SELF.ownerSlug]);
  });

  test('given a ranked login, then /profile/ shows the same badge and card as that member\'s page', async ({ page }) => {
    const api: Api = {
      me: signedIn(SELF.ownerSlug),
      histories: { [SELF.ownerSlug]: [[SELF.devRank + 1, 30], [SELF.devRank, 1]] },
      historyRequests: [],
    };
    await stubApi(page, api);
    const snapshot = async () => {
      await expect(card(page)).toHaveAttribute('data-state', 'history');
      return {
        badgeText: (await badge(page).innerText()).trim(),
        badgeTitle: await badge(page).getAttribute('title'),
        badgeClass: await badge(page).getAttribute('class'),
        cardTitle: await card(page).locator('.rank-card-title').innerText(),
        stats: await card(page).locator('.rank-stat').allInnerTexts(),
      };
    };

    await page.goto(`${site.origin}${base}members/${SELF.ownerSlug}/`);
    const onMemberPage = await snapshot();
    await page.goto(`${site.origin}${base}profile/`);
    const onProfile = await snapshot();
    expect(onProfile).toEqual(onMemberPage);
  });

  test('given a signed-in member with no linked GitHub login, then there is no DEVmeter badge or history card', async ({ page }) => {
    const api: Api = { me: signedIn(null), histories: {}, historyRequests: [] };
    await stubApi(page, api);
    await page.goto(`${site.origin}${base}profile/`);
    await expect(page.locator('#mpv-handle')).toHaveText('@self.test');
    await expect(badge(page)).toBeHidden();
    await expect(card(page)).toBeHidden();
    expect(api.historyRequests).toEqual([]);
  });

  test('given a signed-in member whose linked GitHub login has no rank, then there is no DEVmeter badge or history card', async ({ page }) => {
    const api: Api = { me: signedIn('not-in-the-catalog'), histories: {}, historyRequests: [] };
    await stubApi(page, api);
    await page.goto(`${site.origin}${base}profile/`);
    await expect(page.locator('#mpv-github-pill')).toHaveText('GitHub @not-in-the-catalog');
    await expect(badge(page)).toBeHidden();
    await expect(card(page)).toBeHidden();
    expect(api.historyRequests).toEqual([]);
  });

  test('given a ranked viewer looking at another ranked member, then the profile shows that member\'s rank, not the viewer\'s', async ({ page }) => {
    const api: Api = {
      me: signedIn(SELF.ownerSlug),
      histories: { [OTHER.ownerSlug]: [[OTHER.devRank, 3]] },
      historyRequests: [],
    };
    await stubApi(page, api);
    await page.goto(`${site.origin}${base}profile/?did=${encodeURIComponent(OTHER_DID)}`);
    await expect(page.locator('#mpv-github-pill')).toHaveText(`GitHub @${OTHER.ownerSlug}`);
    await expect(badge(page)).toContainText(`DEVmeter #${OTHER.devRank}`);
    await expect(badge(page)).toHaveAttribute('title', `DEVmeter #${OTHER.devRank} of ${TOTAL}`);
    await expect(card(page)).toHaveAttribute('data-state', 'single');
    await expect(card(page).locator('[data-stat="current"]')).toHaveText(`#${OTHER.devRank} of ${TOTAL}`);
    expect(api.historyRequests).toEqual([OTHER.ownerSlug]);
  });

  test('given a ranked viewer looking at a member with no GitHub link, then there is no DEVmeter badge or history card', async ({ page }) => {
    const api: Api = { me: signedIn(SELF.ownerSlug), histories: {}, historyRequests: [] };
    await stubApi(page, api);
    await page.goto(`${site.origin}${base}profile/?did=${encodeURIComponent(UNLINKED_DID)}`);
    await expect(page.locator('#mpv-handle')).toHaveText('@unlinked.test');
    await expect(badge(page)).toBeHidden();
    await expect(card(page)).toBeHidden();
    expect(api.historyRequests).toEqual([]);
  });

  test('given a signed-out visitor, then the sign-in prompt shows and there is no DEVmeter badge or history card', async ({ page }) => {
    const api: Api = { me: { authenticated: false }, histories: {}, historyRequests: [] };
    await stubApi(page, api);
    await page.goto(`${site.origin}${base}profile/`);
    await expect(page.locator('#profile-unauthenticated')).toBeVisible();
    await expect(badge(page)).toBeHidden();
    await expect(card(page)).toBeHidden();
    expect(api.historyRequests).toEqual([]);
  });

  test('given the rank history is unavailable, then the badge and current rank still show', async ({ page }) => {
    const api: Api = { me: signedIn(SELF.ownerSlug), histories: {}, historyRequests: [] };
    await stubApi(page, api);
    // Registered last, so it is matched before the catch-all stub.
    await page.route(`**${base}api/devrank-history*`, (route) => route.abort('internetdisconnected'));
    await page.goto(`${site.origin}${base}profile/`);
    await expect(badge(page)).toContainText(`DEVmeter #${SELF.devRank}`);
    await expect(card(page)).toHaveAttribute('data-state', 'error');
    await expect(card(page).locator('[data-stat="current"]')).toHaveText(`#${SELF.devRank} of ${TOTAL}`);
    await expect(card(page).getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
