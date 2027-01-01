import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { CommunityStackItem } from '../src/lib/communityCollections.js';
import type { CommunityMemberEntry } from '../src/lib/membersDirectory.js';
import type { Locator } from '@playwright/test';
import { expect, test, type Page } from './pageErrors.js';
import { sentTo, stubApi, type ApiHandlers } from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

const REM = 'https://github.com/RemRemRemRe/RemAbilityUtility';
const ORBIT = 'https://github.com/fixture-cams/OrbitCameraKit';
const ORBIT_CARD_ID = 'resource-fixture-cams-orbitcamerakit-d3a17a';
const HIDDEN_STORAGE_KEY = 'awesomeue_hidden_feed_items';
const PIN_STORAGE_KEY = 'awesomeue_pin_underground';

const toast = (page: Page) => page.locator('#feed-toast');
const section = (page: Page, rowId: string) => page.locator(`section[data-row-id="${rowId}"]`);
const spotlightCards = (page: Page) => page.locator('section[data-row-id="spotlight"] .feed-strip > .feed-card');
const spotlightCard = (page: Page, id: string) => section(page, 'spotlight').locator(`.feed-card[data-card-id="${id}"]`);
const undergroundCard = (page: Page) => spotlightCard(page, 'ue-underground-top');
const cardsFor = (page: Page, subjectUrl: string) => page.locator(`.feed-card[data-subject-url="${subjectUrl}"]`);

async function openHome(page: Page, handlers: ApiHandlers = {}, query = '') {
  const api = await stubApi(page, site.origin, handlers);
  await page.goto(`${site.origin}${base}${query}`);
  return api;
}

async function openMenu(card: Locator) {
  await card.hover();
  await card.locator('.kebab-btn').click();
  await expect(card.locator('.kebab-menu')).toBeVisible();
}

async function chooseMenuAction(card: Locator, action: string) {
  await openMenu(card);
  await card.locator(`[data-menu-action="${action}"]`).click();
}

async function clickBookmark(card: Locator) {
  await card.hover();
  await card.locator('.bookmark-btn').click();
}

function stubClipboard(page: Page, fail = false) {
  return page.addInitScript((shouldFail) => {
    const copied: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = copied;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (shouldFail) throw new Error('denied');
          copied.push(text);
        },
      },
    });
  }, fail);
}

const copiedTexts = (page: Page) => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);

function recordStackTargets(page: Page) {
  return page.addInitScript(() => {
    const targets: unknown[] = [];
    (window as unknown as { __stackTargets: unknown[] }).__stackTargets = targets;
    window.addEventListener('au:add-to-stack', (event) => targets.push((event as CustomEvent).detail));
  });
}

const stackTargets = (page: Page) => page.evaluate(() => (window as unknown as { __stackTargets: unknown[] }).__stackTargets);

async function expectBookmarked(cards: Locator, pressed: boolean) {
  const count = await cards.count();
  expect(count).toBeGreaterThan(0);
  for (const card of await cards.all()) {
    const btn = card.locator('.bookmark-btn');
    await expect(btn).toHaveAttribute('aria-pressed', String(pressed));
    if (pressed) await expect(btn).toHaveClass(/\bis-active\b/);
    else await expect(btn).not.toHaveClass(/\bis-active\b/);
  }
}

test.describe('feed tabs', () => {
  test('when a tab is chosen, then only cards of its kind show, empty rows and the Underground picks hide, and Discover restores all', async ({
    page,
  }) => {
    await openHome(page);
    const pluginsTab = page.locator('.feed-tab[data-feed-filter="resource"]');
    const discoverTab = page.locator('.feed-tab[data-feed-filter="all"]');

    await pluginsTab.click();

    await expect(pluginsTab).toHaveClass(/\bis-active\b/);
    await expect(discoverTab).not.toHaveClass(/\bis-active\b/);
    await expect(page.locator('.feed-card:visible')).not.toHaveCount(0);
    const shownKinds = await page.locator('.feed-card:visible').evaluateAll((cards) =>
      cards.map((c) => c.getAttribute('data-card-kind')),
    );
    expect(new Set(shownKinds)).toEqual(new Set(['resource']));
    await expect(section(page, 'spotlight')).toBeVisible();
    await expect(section(page, 'spotlight')).toHaveClass(/\bis-filtered\b/);
    await expect(section(page, 'creators')).toBeHidden();
    await expect(section(page, 'underground-picks')).toBeHidden();
    await expect(undergroundCard(page)).toBeHidden();

    await discoverTab.click();

    await expect(discoverTab).toHaveClass(/\bis-active\b/);
    await expect(pluginsTab).not.toHaveClass(/\bis-active\b/);
    await expect(section(page, 'creators')).toBeVisible();
    await expect(section(page, 'underground-picks')).toBeVisible();
    await expect(section(page, 'spotlight')).not.toHaveClass(/\bis-filtered\b/);
    await expect(undergroundCard(page)).toBeVisible();
    await expect(section(page, 'stacks')).toBeHidden();
  });

  test('when Creators is chosen, then only the creators row shows', async ({ page }) => {
    await openHome(page);
    await page.locator('.feed-tab[data-feed-filter="creator"]').click();

    await expect(section(page, 'creators')).toBeVisible();
    await expect(section(page, 'spotlight')).toBeHidden();
    await expect(section(page, 'mixed-feed')).toBeHidden();
  });
});

test.describe('card menus', () => {
  test('when a card menu opens, then it is expanded; opening another closes it; pressing it again or clicking outside closes it', async ({
    page,
  }) => {
    await openHome(page);
    const orbit = spotlightCard(page, ORBIT_CARD_ID);
    const ug = undergroundCard(page);

    await openMenu(orbit);
    await expect(orbit.locator('.kebab-btn')).toHaveAttribute('aria-expanded', 'true');

    await openMenu(ug);
    await expect(orbit.locator('.kebab-menu')).toBeHidden();
    await expect(orbit.locator('.kebab-btn')).toHaveAttribute('aria-expanded', 'false');
    await expect(ug.locator('.kebab-btn')).toHaveAttribute('aria-expanded', 'true');

    await ug.locator('.kebab-btn').click();
    await expect(ug.locator('.kebab-menu')).toBeHidden();
    await expect(ug.locator('.kebab-btn')).toHaveAttribute('aria-expanded', 'false');

    await openMenu(orbit);
    await page.locator('.feed-tabs').click({ position: { x: 2, y: 2 } });
    await expect(orbit.locator('.kebab-menu')).toBeHidden();
    await expect(orbit.locator('.kebab-btn')).toHaveAttribute('aria-expanded', 'false');
  });

  test('when a menu action is chosen, then the menu closes', async ({ page }) => {
    await openHome(page);
    const orbit = spotlightCard(page, ORBIT_CARD_ID);

    await chooseMenuAction(orbit, 'report');

    await expect(orbit.locator('.kebab-menu')).toBeHidden();
    await expect(orbit.locator('.kebab-btn')).toHaveAttribute('aria-expanded', 'false');
  });

  test('when "Why am I seeing this?" is chosen, then the toast shows the card reason', async ({ page }) => {
    await openHome(page);
    const orbit = spotlightCard(page, ORBIT_CARD_ID);
    const reason = await orbit.getAttribute('data-reason');
    expect(reason).toBeTruthy();

    await chooseMenuAction(orbit, 'why');

    await expect(toast(page)).toBeVisible();
    await expect(toast(page)).toHaveText(reason!);
  });

  for (const [action, message] of [
    ['report', 'Reported for review'],
    ['translate', 'Translation requested'],
    ['follow', 'Following fixture-cams'],
    ['block-tag', 'Muted #'],
  ] as const) {
    test(`when "${action}" is chosen, then the toast says "${message}…"`, async ({ page }) => {
      await openHome(page);
      const orbit = spotlightCard(page, ORBIT_CARD_ID);
      const tag = await orbit.getAttribute('data-primary-tag');

      await chooseMenuAction(orbit, action);

      await expect(toast(page)).toHaveText(action === 'block-tag' ? `Muted #${tag}` : message);
      await expect(orbit).toBeVisible();
    });
  }

  test('when Share is chosen, then the card link is copied and the toast confirms it', async ({ page }) => {
    await stubClipboard(page);
    await openHome(page);

    await chooseMenuAction(spotlightCard(page, ORBIT_CARD_ID), 'share');

    await expect(toast(page)).toHaveText('Share link copied');
    expect(await copiedTexts(page)).toEqual([`${site.origin}${base}resources/fixture-cams-orbitcamerakit-d3a17a/`]);
  });

  test('given copying fails, when Share is chosen, then the toast still confirms it', async ({ page }) => {
    await stubClipboard(page, true);
    await openHome(page);

    await chooseMenuAction(spotlightCard(page, ORBIT_CARD_ID), 'share');

    await expect(toast(page)).toHaveText('Share link copied');
  });

  test('when Block is chosen, then the card hides and the toast names the author, but it returns on reload', async ({ page }) => {
    await openHome(page);
    const orbit = spotlightCard(page, ORBIT_CARD_ID);

    await chooseMenuAction(orbit, 'block-author');

    await expect(toast(page)).toHaveText('Blocked fixture-cams');
    await expect(orbit).toBeHidden();
    await expect(orbit).toHaveClass(/\bis-hidden-by-user\b/);

    await page.reload();
    await expect(spotlightCard(page, ORBIT_CARD_ID)).toBeVisible();
  });

  test('when Downvote is chosen without a subject, then no vote is sent', async ({ page }) => {
    const api = await openHome(page);
    await chooseMenuAction(undergroundCard(page), 'downvote');

    await expect(undergroundCard(page).locator('.kebab-menu')).toBeHidden();
    expect(sentTo(api, 'POST', '/api/votes')).toEqual([]);
  });
});

test.describe('copy link', () => {
  test('when Copy link is pressed, then the card link is copied and the toast says so', async ({ page }) => {
    await stubClipboard(page);
    await openHome(page);
    const orbit = spotlightCard(page, ORBIT_CARD_ID);

    await orbit.locator('.copy-link-btn').click();

    await expect(toast(page)).toHaveText('Link copied');
    expect(await copiedTexts(page)).toEqual([`${site.origin}${base}resources/fixture-cams-orbitcamerakit-d3a17a/`]);
  });

  test('given copying fails, when Copy link is pressed, then the toast shows the link instead', async ({ page }) => {
    await stubClipboard(page, true);
    await openHome(page);

    await spotlightCard(page, ORBIT_CARD_ID).locator('.copy-link-btn').click();

    await expect(toast(page)).toHaveText(`${site.origin}${base}resources/fixture-cams-orbitcamerakit-d3a17a/`);
  });
});

test.describe('toast', () => {
  test('given a toast, then it hides after 2.8 seconds, and a new message restarts the wait', async ({ page }) => {
    await page.clock.install();
    await openHome(page);
    const orbit = spotlightCard(page, ORBIT_CARD_ID);

    await chooseMenuAction(orbit, 'report');
    await expect(toast(page)).toBeVisible();
    await page.clock.runFor(2000);
    await expect(toast(page)).toBeVisible();

    await chooseMenuAction(orbit, 'translate');
    await expect(toast(page)).toHaveText('Translation requested');
    await page.clock.runFor(2000);
    await expect(toast(page)).toBeVisible();
    await page.clock.runFor(900);
    await expect(toast(page)).toBeHidden();
  });
});

test.describe('hiding cards', () => {
  test('when Hide is chosen, then the card hides, is remembered with its details, and stays hidden after a reload and in every tab', async ({
    page,
  }) => {
    await openHome(page);
    const orbit = spotlightCard(page, ORBIT_CARD_ID);

    await chooseMenuAction(orbit, 'hide');

    await expect(toast(page)).toHaveText('Hidden from feed (view in menu → Hidden)');
    await expect(orbit).toBeHidden();
    const stored = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), HIDDEN_STORAGE_KEY)) ?? '[]');
    expect(stored).toEqual([
      {
        id: ORBIT_CARD_ID,
        title: 'OrbitCameraKit',
        kind: 'resource',
        detailHref: `${base}resources/fixture-cams-orbitcamerakit-d3a17a/`,
        authorName: 'fixture-cams',
        hiddenAt: expect.any(String),
      },
    ]);

    await page.reload();
    const hiddenCards = page.locator(`.feed-card[data-card-id="${ORBIT_CARD_ID}"]`);
    expect(await hiddenCards.count()).toBeGreaterThan(1);
    for (const card of await hiddenCards.all()) await expect(card).toBeHidden();

    await page.locator('.feed-tab[data-feed-filter="resource"]').click();
    for (const card of await hiddenCards.all()) await expect(card).toBeHidden();
    await page.locator('.feed-tab[data-feed-filter="all"]').click();
    for (const card of await hiddenCards.all()) await expect(card).toBeHidden();
  });

  test('when the only visible card of a row is hidden, then the row hides', async ({ page }) => {
    await openHome(page);
    await page.locator('.feed-tab[data-feed-filter="quiet-gem"]').click();
    const gem = section(page, 'mixed-feed').locator('.feed-card[data-card-kind="quiet-gem"]');
    await expect(gem).toHaveCount(1);

    await chooseMenuAction(gem, 'hide');

    await expect(section(page, 'mixed-feed')).toBeHidden();
  });

  test('given a hidden review card, when recent reviews load, then it stays hidden', async ({ page }) => {
    const reviewId = 'review-at://did:plc:a/org.awesomeunreal.review/1';
    await page.addInitScript(
      ([key, id]) => localStorage.setItem(key, JSON.stringify([{ id, title: 'x', kind: 'review', detailHref: '/', authorName: '' }])),
      [HIDDEN_STORAGE_KEY, reviewId],
    );
    await openHome(page, { 'GET /api/reviews': () => ({ json: { ok: true, reviews: [recentReview()] } }) });

    const review = section(page, 'mixed-feed').locator('.feed-card--review');
    await expect(review).toHaveCount(1);
    await expect(review).toBeHidden();
    await expect(review).toHaveClass(/\bis-hidden-by-user\b/);
  });
});

test.describe('the UE Underground pin', () => {
  test('when it is pinned, then it moves first and stays first after a reload; unpinning puts it back second', async ({ page }) => {
    await openHome(page);
    await expect(spotlightCards(page).nth(1)).toHaveAttribute('data-card-id', 'ue-underground-top');
    await expect(undergroundCard(page).locator('[data-menu-action="toggle-pin"]')).toHaveText('Pin to #1');

    await chooseMenuAction(undergroundCard(page), 'toggle-pin');

    await expect(toast(page)).toHaveText('UE Underground pinned to #1');
    await expect(spotlightCards(page).first()).toHaveAttribute('data-card-id', 'ue-underground-top');
    await expect(undergroundCard(page).locator('[data-menu-action="toggle-pin"]')).toHaveText('Unpin from #1');
    expect(await page.evaluate((key) => localStorage.getItem(key), PIN_STORAGE_KEY)).toBe('1');

    await page.reload();
    await expect(spotlightCards(page).first()).toHaveAttribute('data-card-id', 'ue-underground-top');
    await expect(undergroundCard(page).locator('[data-menu-action="toggle-pin"]')).toHaveText('Unpin from #1');

    await chooseMenuAction(undergroundCard(page), 'toggle-pin');

    await expect(toast(page)).toHaveText('UE Underground unpinned from #1');
    await expect(spotlightCards(page).nth(1)).toHaveAttribute('data-card-id', 'ue-underground-top');
    await expect(spotlightCards(page).first()).toHaveAttribute('data-card-id', 'resource-remremremre-remabilityutility-1fd781');
    await expect(undergroundCard(page).locator('[data-menu-action="toggle-pin"]')).toHaveText('Pin to #1');
    expect(await page.evaluate((key) => localStorage.getItem(key), PIN_STORAGE_KEY)).toBeNull();
  });
});

test.describe('bookmarks', () => {
  test('given watched resources, then every card of a watched resource shows as bookmarked, including review cards', async ({ page }) => {
    await openHome(page, {
      'GET /api/watch': () => ({ json: { watches: [{ subjectUrl: `${REM.replace('https://github.com', 'http://WWW.GitHub.com')}.git/` }] } }),
      'GET /api/reviews': () => ({ json: { ok: true, reviews: [recentReview()] } }),
    });

    await expect(section(page, 'mixed-feed').locator('.feed-card--review')).toHaveCount(1);
    await expectBookmarked(cardsFor(page, REM), true);
    await expectBookmarked(cardsFor(page, ORBIT), false);
  });

  test('when a resource is bookmarked and then unbookmarked, then each change is saved and every card of it follows', async ({ page }) => {
    const api = await openHome(page, {
      'POST /api/watch': () => ({ json: { ok: true, atUri: 'at://w/1' } }),
      'DELETE /api/watch': () => ({ json: { ok: true } }),
    });
    const first = cardsFor(page, REM).first();

    await clickBookmark(first);

    await expect(toast(page)).toHaveText('Saved to Read Later');
    await expectBookmarked(cardsFor(page, REM), true);
    expect(sentTo(api, 'POST', '/api/watch').map((r) => r.body)).toEqual([{ subjectUrl: REM }]);

    await clickBookmark(first);

    await expect(toast(page)).toHaveText('Removed from Read Later');
    await expectBookmarked(cardsFor(page, REM), false);
    expect(sentTo(api, 'DELETE', '/api/watch').map((r) => r.query.get('subjectUrl'))).toEqual([REM]);
  });

  test('when "Read it later" is chosen from the menu, then the resource is bookmarked', async ({ page }) => {
    const api = await openHome(page, { 'POST /api/watch': () => ({ json: { ok: true } }) });

    await chooseMenuAction(spotlightCard(page, ORBIT_CARD_ID), 'bookmark');

    await expect(toast(page)).toHaveText('Saved to Read Later');
    await expectBookmarked(cardsFor(page, ORBIT), true);
    expect(sentTo(api, 'POST', '/api/watch').map((r) => r.body)).toEqual([{ subjectUrl: ORBIT }]);
  });

  test('given a signed-out visitor, when they bookmark, then it is undone and they are told to sign in', async ({ page }) => {
    await openHome(page, { 'POST /api/watch': () => ({ status: 401, json: { error: 'unauthorized' } }) });

    await clickBookmark(cardsFor(page, REM).first());

    await expect(toast(page)).toHaveText('Sign in on your Profile to save Read Later');
    await expectBookmarked(cardsFor(page, REM), false);
  });

  test('given the server refuses with a message, when they unbookmark, then it is undone and the message shown', async ({ page }) => {
    await openHome(page, {
      'GET /api/watch': () => ({ json: { watches: [{ subjectUrl: REM }] } }),
      'DELETE /api/watch': () => ({ status: 429, json: { error: 'rate_limited', message: 'Slow down' } }),
    });
    await expectBookmarked(cardsFor(page, REM), true);

    await clickBookmark(cardsFor(page, REM).first());

    await expect(toast(page)).toHaveText('Slow down');
    await expectBookmarked(cardsFor(page, REM), true);
  });

  test('given the server fails without a message, when they bookmark, then the client fallback message is shown', async ({ page }) => {
    await openHome(page, { 'POST /api/watch': () => ({ status: 500, json: { error: 'internal' } }) });

    await clickBookmark(cardsFor(page, REM).first());

    await expect(toast(page)).toHaveText('Failed to watch resource.');
    await expectBookmarked(cardsFor(page, REM), false);
  });

  test('given a card with no subject, when it is bookmarked twice, then it toggles in place without asking the server', async ({ page }) => {
    const api = await openHome(page);
    const ug = undergroundCard(page);

    await clickBookmark(ug);
    await expect(toast(page)).toHaveText('Saved to Read Later');
    await expectBookmarked(ug, true);

    await clickBookmark(ug);
    await expect(toast(page)).toHaveText('Removed from Read Later');
    await expectBookmarked(ug, false);
    expect(api.requests.filter((r) => r.path === '/api/watch' && r.method !== 'GET')).toEqual([]);
  });
});

test.describe('add to stack', () => {
  test('when "Add to Stack…" is chosen on a resource card, then the stack modal opens for its title and subject', async ({ page }) => {
    await recordStackTargets(page);
    await openHome(page);

    await chooseMenuAction(spotlightCard(page, ORBIT_CARD_ID), 'add-to-stack');

    expect(await stackTargets(page)).toEqual([{ title: 'OrbitCameraKit', subjectUrl: ORBIT }]);
    await expect(page.getByRole('dialog', { name: "Add 'OrbitCameraKit' to stacks" })).toBeVisible();
  });

  test('given a card with no subject, when "Add to Stack…" is chosen, then its external link is used', async ({ page }) => {
    await recordStackTargets(page);
    await openHome(page);

    await chooseMenuAction(undergroundCard(page), 'add-to-stack');

    expect(await stackTargets(page)).toEqual([{ title: 'UE Underground', subjectUrl: `${base}underground/` }]);
  });
});

function stack(n: number, overrides: Partial<CommunityStackItem> = {}): CommunityStackItem {
  return {
    atUri: `at://did:plc:s/org.awesomeunreal.stack/${n}`,
    authorDid: 'did:plc:s',
    authorHandle: 'stacker.bsky.social',
    authorDisplayName: 'Stacker',
    authorAvatarUrl: null,
    authorGithubLogin: null,
    name: `Stack ${n}`,
    description: null,
    targetUeVersion: null,
    items: [{ subjectUrl: REM }, { subjectUrl: ORBIT }],
    isPublic: true,
    createdAt: '2026-12-20T10:00:00Z',
    ...overrides,
  };
}

test.describe('community stacks', () => {
  test('given community stacks, then the first eight become cards before the row end, and the Stacks tab shows them', async ({ page }) => {
    const stacks = [
      stack(1, { authorAvatarUrl: 'https://cdn.example.com/stacker.png', targetUeVersion: '5.4' }),
      stack(2, { authorHandle: null, authorDisplayName: null, items: [{ subjectUrl: REM }] }),
      ...Array.from({ length: 7 }, (_, i) => stack(i + 3)),
    ];
    await openHome(page, { 'GET /api/stacks': () => ({ json: { ok: true, stacks } }) });

    const row = section(page, 'stacks');
    const cards = row.locator('.feed-strip > .feed-card');
    await expect(cards).toHaveCount(8);
    await expect(row).toBeVisible();
    await expect(row.locator('.feed-strip > :last-child')).toHaveClass('strip-end-card');

    const first = cards.first();
    const detailHref = `${base}stacks/?stack=${encodeURIComponent(stacks[0].atUri)}`;
    await expect(first).toHaveClass('feed-card feed-card--stack');
    await expect(first).toHaveAttribute('data-card-id', stacks[0].atUri);
    await expect(first).toHaveAttribute('data-card-kind', 'stack');
    await expect(first).toHaveAttribute('data-detail-href', detailHref);
    await expect(first).toHaveAttribute('data-external-url', detailHref);
    await expect(first).toHaveAttribute('data-subject-url', '');
    await expect(first).toHaveAttribute('data-reason', 'Live community project stack');
    await expect(first).toHaveAttribute('data-author', 'Stacker');
    await expect(first).toHaveAttribute('data-primary-tag', 'Project Stack');
    await expect(first.locator('.feed-card-author img')).toHaveAttribute('src', 'https://cdn.example.com/stacker.png');
    await expect(first.locator('.author-label')).toHaveText('@stacker.bsky.social');
    await expect(first.locator('.open-pill')).toHaveAttribute('href', detailHref);
    await expect(first.locator('a.feed-card-body--stack')).toHaveAttribute('href', detailHref);
    await expect(first.locator('.collage-placeholder')).toHaveText('Project Stack');
    await expect(first.locator('.feed-card-title')).toHaveText('Stack 1');
    await expect(first.locator('.stack-curator')).toHaveText('by curator:@stacker.bsky.social');
    await expect(first.locator('.feed-card-meta')).toHaveText('2 plugins · UE 5.4+');
    await expect(first.locator('.feed-card-bottom .impressions')).toHaveText('2 plugins');

    const second = cards.nth(1);
    await expect(second.locator('.author-monogram')).toHaveText('@');
    await expect(second.locator('.author-label')).toHaveText('@community');
    await expect(second.locator('.feed-card-meta')).toHaveText('1 plugin');
    await expect(second.locator('.feed-card-bottom .impressions')).toHaveText('1 plugins');

    await page.locator('.feed-tab[data-feed-filter="stack"]').click();
    await expect(row).toBeVisible();
    await expect(section(page, 'spotlight')).toBeHidden();
    await expect(cards.first()).toBeVisible();
  });
});

function member(overrides: Partial<CommunityMemberEntry> & Pick<CommunityMemberEntry, 'did'>): CommunityMemberEntry {
  return {
    handle: null,
    displayName: null,
    bio: null,
    avatarUrl: null,
    bannerUrl: null,
    websiteUrl: null,
    ueVersions: [],
    platforms: [],
    githubLogin: null,
    isMaintainer: false,
    updatedAt: null,
    ...overrides,
  };
}

test.describe('community maintainer cards', () => {
  const CLAIMED = member({
    did: 'did:plc:cams',
    handle: 'zanzibar.bsky.social',
    displayName: 'Zanzibar Quill',
    bio: 'Cameras all day',
    avatarUrl: 'https://cdn.example.com/zq.png',
    githubLogin: 'fixture-cams',
    isMaintainer: true,
  });
  const NEWCOMER = member({
    did: 'did:plc:newbee',
    handle: '@zanzibee.bsky.social',
    displayName: 'Zanzi Bee',
    avatarUrl: 'https://cdn.example.com/bee.png',
    bio: 'Learning',
  });
  const GITHUB_ONLY = member({
    did: 'did:plc:gh',
    handle: 'zanghost.bsky.social',
    displayName: 'Zan Ghost',
    githubLogin: 'zan-ghost',
  });
  const NO_AVATAR = member({ did: 'did:plc:mono', handle: 'zanmono.bsky.social', displayName: 'Zan Mono Gram' });

  async function openSearch(page: Page, q: string) {
    await page.route('https://public.api.bsky.app/**', (route) => route.fulfill({ status: 404, json: {} }));
    await openHome(page, { 'GET /api/members': () => ({ json: { members: [CLAIMED, NEWCOMER, GITHUB_ONLY, NO_AVATAR] } }) }, `?q=${q}`);
  }

  const maintainerCard = (page: Page, name: string) =>
    page.locator('#maintainer-grid .maintainer-card').filter({ has: page.locator('.maintainer-name', { hasText: name }) });

  test('given a member whose GitHub login has a card, then that card takes their name, avatar and handle, and their listings are found by their name', async ({
    page,
  }) => {
    await openSearch(page, 'zanzibar');

    const card = maintainerCard(page, 'Zanzibar Quill');
    await expect(card).toHaveCount(1);
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('href', `${base}members/fixture-cams/`);
    await expect(card.locator('img.maintainer-avatar')).toHaveAttribute('src', 'https://cdn.example.com/zq.png');
    await expect(card.locator('img.maintainer-avatar')).toHaveAttribute('alt', 'Zanzibar Quill');
    await expect(card.locator('.maintainer-meta')).toHaveText('@zanzibar.bsky.social · Maintainer');
    await expect(page.locator('#maintainer-grid .maintainer-card')).toHaveCount(9);
    await expect(page.locator('#home-catalog-grid .card:visible .card-title')).toHaveText(['OrbitCameraKit']);
  });

  test('given members with no card, then each gets a new card linking to their profile, found by handle', async ({ page }) => {
    await openSearch(page, 'zan');

    const bee = maintainerCard(page, 'Zanzi Bee');
    await expect(bee).toBeVisible();
    await expect(bee).toHaveAttribute('href', `${base}profile/?did=${encodeURIComponent('did:plc:newbee')}`);
    await expect(bee.locator('img.maintainer-avatar')).toHaveAttribute('src', 'https://cdn.example.com/bee.png');
    await expect(bee.locator('img.maintainer-avatar')).toHaveAttribute('width', '40');
    await expect(bee.locator('img.maintainer-avatar')).toHaveAttribute('loading', 'lazy');
    await expect(bee.locator('.maintainer-meta')).toHaveText('@zanzibee.bsky.social · Member');

    const ghost = maintainerCard(page, 'Zan Ghost');
    await expect(ghost.locator('img.maintainer-avatar')).toHaveAttribute('src', 'https://github.com/zan-ghost.png?size=96');

    const mono = maintainerCard(page, 'Zan Mono Gram');
    await expect(mono.locator('.maintainer-avatar-monogram')).toHaveText('ZM');
    await expect(mono.locator('.maintainer-avatar-monogram')).toHaveAttribute('aria-hidden', 'true');
    await expect(mono.locator('.maintainer-meta')).toHaveText('@zanmono.bsky.social · Member');

    await expect(page.locator('#maintainer-results-heading')).toHaveText('Maintainers & Members (4)');
  });

  test('given a new member card, when the search does not match it, then it stays hidden', async ({ page }) => {
    await openSearch(page, 'zanzibee');

    await expect(maintainerCard(page, 'Zanzi Bee')).toBeVisible();
    await expect(maintainerCard(page, 'Zan Ghost')).toBeHidden();
    await expect(maintainerCard(page, 'Zan Mono Gram')).toBeHidden();
  });
});

function recentReview(overrides: Record<string, unknown> = {}) {
  return {
    atUri: 'at://did:plc:a/org.awesomeunreal.review/1',
    authorDid: 'did:plc:a',
    authorHandle: 'alice.bsky.social',
    authorDisplayName: 'Alice',
    authorAvatarUrl: null,
    authorGithubLogin: null,
    subjectUrl: REM,
    rating: 4,
    title: 'Solid',
    body: 'Works fine in 5.6.',
    ueVersion: '5.6',
    compatStatus: 'works',
    platform: 'Win64',
    createdAt: '2026-12-20T10:00:00Z',
    resource: {
      id: 'remremremre-remabilityutility-1fd781',
      name: 'RemAbilityUtility',
      category: 'Ability System',
      categoryGroupSlug: null,
      imageUrl: null,
    },
    ...overrides,
  };
}

test.describe('recent review cards', () => {
  test('given more recent reviews than review slots, then four are asked for, four are placed, and the row end moves past them', async ({
    page,
  }) => {
    const reviews = Array.from({ length: 5 }, (_, i) => recentReview({ atUri: `at://did:plc:a/org.awesomeunreal.review/${i}` }));
    const api = await openHome(page, { 'GET /api/reviews': () => ({ json: { ok: true, reviews } }) });

    const strip = section(page, 'mixed-feed').locator('.feed-strip');
    await expect(strip.locator('.feed-card--review')).toHaveCount(4);
    expect(sentTo(api, 'GET', '/api/reviews').map((r) => r.query.get('recent'))).toEqual(['4']);

    const placement = await strip.evaluate((el) => {
      const columns = Array.from(el.querySelectorAll<HTMLElement>(':scope > .feed-card')).map((card) => card.style.gridColumn);
      const end = el.querySelector<HTMLElement>(':scope > .strip-end-card')!;
      return { columns, endColumn: end.style.gridColumn, lastIsEnd: el.lastElementChild === end };
    });
    const lastColumns = placement.columns.map((column) => {
      const match = /^(\d+) \/ span (\d+)$/.exec(column);
      expect(match, column).not.toBeNull();
      return Number(match![1]) + Number(match![2]) - 1;
    });
    expect(placement.endColumn).toBe(String(Math.max(...lastColumns) + 1));
    expect(placement.lastIsEnd).toBe(true);
  });

  test('given a review card, then it is built from the server-rendered card template with its menu working', async ({ page }) => {
    await openHome(page, { 'GET /api/reviews': () => ({ json: { ok: true, reviews: [recentReview()] } }) });
    const review = section(page, 'mixed-feed').locator('.feed-card--review');
    await expect(review).toHaveCount(1);
    await expect(review.locator('.kebab-menu [data-menu-action]')).toHaveCount(11);

    await chooseMenuAction(review, 'why');
    await expect(toast(page)).toHaveText('Recent community review');
  });
});
