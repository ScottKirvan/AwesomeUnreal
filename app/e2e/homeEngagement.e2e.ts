import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page } from './pageErrors.js';
import { sentTo, stubApi, type ApiHandlers, type ApiRequest } from './signedInApi.js';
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

const REM = 'https://github.com/RemRemRemRe/RemAbilityUtility';
const ORBIT = 'https://github.com/fixture-cams/OrbitCameraKit';
const SEEN_STORAGE_KEY = 'au_feed_impressions_seen_v1';

const cardsFor = (page: Page, key: string) => page.locator(`.feed-card[data-engagement-key="${key}"]`);
const requestedKeys = (request: ApiRequest, param: string) => (request.query.get(param) ?? '').split(',');

async function openHome(page: Page, handlers: ApiHandlers) {
  const api = await stubApi(page, site.origin, handlers);
  await page.goto(`${site.origin}${base}`);
  return api;
}

test.describe('homepage engagement counts', () => {
  test('given vote counts and my votes, then every card with that key shows the count and my vote', async ({ page }) => {
    const api = await openHome(page, {
      'GET /api/votes': () => ({
        json: {
          counts: { [REM]: { upvotes: 7, downvotes: 1 }, [ORBIT]: { upvotes: 2, downvotes: 3 } },
          myVotes: { [REM]: 1, [ORBIT]: -1 },
        },
      }),
    });

    const rem = cardsFor(page, REM);
    expect(await rem.count()).toBeGreaterThan(1);
    await expect(rem.locator('.upvote-count')).toHaveText(Array(await rem.count()).fill('7'));
    for (const card of await rem.all()) {
      await expect(card.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'true');
      await expect(card.locator('.upvote-btn')).toHaveClass(/\bis-active\b/);
      await expect(card.locator('.downvote-btn')).toHaveAttribute('aria-pressed', 'false');
      await expect(card.locator('.downvote-btn')).not.toHaveClass(/\bis-active\b/);
    }

    const orbit = cardsFor(page, ORBIT).first();
    await expect(orbit.locator('.upvote-count')).toHaveText('2');
    await expect(orbit.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'false');
    await expect(orbit.locator('.downvote-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(orbit.locator('.downvote-btn')).toHaveClass(/\bis-active\b/);

    const keys = requestedKeys(sentTo(api, 'GET', '/api/votes')[0], 'subjectKeys');
    expect(keys).toContain(REM);
    expect(keys).toContain('news-unreal-engine-yt-0');
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('given a count for a key with no vote of mine, then neither vote button is pressed', async ({ page }) => {
    await openHome(page, {
      'GET /api/votes': () => ({ json: { counts: { [REM]: { upvotes: 4, downvotes: 0 } }, myVotes: {} } }),
    });
    const card = cardsFor(page, REM).first();
    await expect(card.locator('.upvote-count')).toHaveText('4');
    await expect(card.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'false');
    await expect(card.locator('.downvote-btn')).toHaveAttribute('aria-pressed', 'false');
  });

  test('given impression counts, then each card shows its count abbreviated', async ({ page }) => {
    const api = await openHome(page, {
      'GET /api/impressions': () => ({ json: { impressions: { [REM]: 1500, [ORBIT]: 2_000_000 } } }),
    });
    await expect(cardsFor(page, REM).first().locator('.impressions-count')).toHaveText('1.5K');
    await expect(cardsFor(page, ORBIT).first().locator('.impressions-count')).toHaveText('2M');
    expect(requestedKeys(sentTo(api, 'GET', '/api/impressions')[0], 'subjectKeys')).toContain(REM);
  });

  test('given rating summaries, then cards show the review count and one live rating badge', async ({ page }) => {
    const api = await openHome(page, {
      'GET /api/ratings-summary': () => ({
        json: {
          summaries: {
            [REM]: { reviewCount: 2, averageRating: 4.25 },
            [ORBIT]: { reviewCount: 0, averageRating: null },
          },
        },
      }),
    });

    const rem = cardsFor(page, REM).first();
    await expect(rem.locator('.comments-count')).toHaveText('2');
    await expect(rem.locator('.feed-card-badges .live-rating-badge')).toHaveText('★ 4.3 (2)');
    await expect(rem.locator('.live-rating-badge')).toHaveClass('badge badge-green live-rating-badge');
    await expect(rem.locator('.live-rating-badge')).toHaveCount(1);

    const orbit = cardsFor(page, ORBIT).first();
    await expect(orbit.locator('.comments-count')).toHaveText('0');
    await expect(orbit.locator('.live-rating-badge')).toHaveCount(0);

    const requests = sentTo(api, 'GET', '/api/ratings-summary');
    const urls = requests.flatMap((r) => requestedKeys(r, 'subjectUrls'));
    expect(urls).toContain(REM);
    expect(urls).toContain(ORBIT);
    expect(urls).not.toContain('');
    expect(new Set(urls).size).toBe(urls.length);
  });

  test('given the engagement APIs fail, then the cards keep empty counts and the page raises no error', async ({
    page,
  }) => {
    const failing = () => ({ status: 500, json: { error: 'internal' } });
    const api = await openHome(page, {
      'GET /api/votes': failing,
      'GET /api/impressions': failing,
      'GET /api/ratings-summary': failing,
      'POST /api/impressions': failing,
    });
    await expect.poll(() => sentTo(api, 'POST', '/api/impressions').length).toBeGreaterThan(0);
    const counts = page.locator('.upvote-count, .comments-count, .impressions-count');
    expect((await counts.allTextContents()).filter((text) => text.trim() !== '')).toEqual([]);
    await expect(page.locator('.live-rating-badge')).toHaveCount(0);
  });
});

test.describe('homepage voting', () => {
  test('given a signed-in member, when they upvote a card, then the vote is sent and the server counts shown', async ({
    page,
  }) => {
    const api = await openHome(page, {
      'GET /api/votes': () => ({ json: { counts: { [REM]: { upvotes: 3, downvotes: 0 } }, myVotes: {} } }),
      'POST /api/votes': () => ({ json: { subjectKey: REM, upvotes: 10, downvotes: 0, myVote: 1 } }),
    });
    const card = cardsFor(page, REM).first();
    await expect(card.locator('.upvote-count')).toHaveText('3');

    await card.locator('.upvote-btn').click();

    await expect(card.locator('.upvote-count')).toHaveText('10');
    await expect(card.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(cardsFor(page, REM).last().locator('.upvote-count')).toHaveText('10');
    expect(sentTo(api, 'POST', '/api/votes').map((r) => r.body)).toEqual([{ subjectKey: REM, vote: 1 }]);
  });

  test('given my upvote, when I upvote again, then the vote is cleared', async ({ page }) => {
    const api = await openHome(page, {
      'GET /api/votes': () => ({ json: { counts: { [REM]: { upvotes: 3, downvotes: 0 } }, myVotes: { [REM]: 1 } } }),
      'POST /api/votes': () => ({ json: { subjectKey: REM, upvotes: 2, downvotes: 0, myVote: 0 } }),
    });
    const card = cardsFor(page, REM).first();
    await expect(card.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'true');

    await card.locator('.upvote-btn').click();

    await expect(card.locator('.upvote-count')).toHaveText('2');
    await expect(card.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'false');
    expect(sentTo(api, 'POST', '/api/votes').map((r) => r.body)).toEqual([{ subjectKey: REM, vote: 0 }]);
  });

  test('given my upvote, when I downvote, then the optimistic count drops by one before the server answers', async ({
    page,
  }) => {
    let answer: () => void = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route(
      (url) => url.origin === site.origin && url.pathname === `${base}api/votes`,
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({ json: { counts: { [REM]: { upvotes: 5, downvotes: 0 } }, myVotes: { [REM]: 1 } } });
          return;
        }
        await answered;
        await route.fulfill({ json: { subjectKey: REM, upvotes: 4, downvotes: 1, myVote: -1 } });
      },
    );
    await page.goto(`${site.origin}${base}`);
    const card = cardsFor(page, REM).first();
    await expect(card.locator('.upvote-count')).toHaveText('5');

    await card.locator('.downvote-btn').click();

    await expect(card.locator('.upvote-count')).toHaveText('4');
    await expect(card.locator('.downvote-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'false');
    answer();
    await expect(card.locator('.downvote-btn')).toHaveClass(/\bis-active\b/);
  });

  test('given a signed-out visitor, when they upvote, then the vote is undone and they are told to sign in', async ({
    page,
  }) => {
    await openHome(page, {
      'POST /api/votes': () => ({ status: 401, json: { error: 'unauthorized' } }),
    });
    const card = cardsFor(page, REM).first();

    await card.locator('.upvote-btn').click();

    await expect(page.locator('#feed-toast')).toHaveText('Sign in on your Profile to vote');
    await expect(page.locator('#feed-toast')).toBeVisible();
    await expect(card.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'false');
    await expect(card.locator('.upvote-count')).toHaveText('0');
  });

  test('given the vote is refused for another reason, then the vote is undone and the server message shown', async ({
    page,
  }) => {
    await openHome(page, {
      'GET /api/votes': () => ({ json: { counts: { [REM]: { upvotes: 3, downvotes: 0 } }, myVotes: {} } }),
      'POST /api/votes': () => ({ status: 429, json: { message: 'Slow down' } }),
    });
    const card = cardsFor(page, REM).first();
    await expect(card.locator('.upvote-count')).toHaveText('3');

    await card.locator('.upvote-btn').click();

    await expect(page.locator('#feed-toast')).toHaveText('Slow down');
    await expect(card.locator('.upvote-count')).toHaveText('3');
    await expect(card.locator('.upvote-btn')).toHaveAttribute('aria-pressed', 'false');
  });

  test('given the vote fails with no message, then a generic failure is shown', async ({ page }) => {
    await openHome(page, {
      'POST /api/votes': () => ({ status: 500, json: {} }),
    });
    await cardsFor(page, REM).first().locator('.upvote-btn').click();
    await expect(page.locator('#feed-toast')).toHaveText('Could not save vote');
  });

  test("when Downvote is chosen from a card's menu, then a downvote is sent", async ({ page }) => {
    const api = await openHome(page, {
      'POST /api/votes': () => ({ json: { subjectKey: REM, upvotes: 0, downvotes: 1, myVote: -1 } }),
    });
    const card = cardsFor(page, REM).first();

    await card.hover();
    await card.locator('.kebab-btn').click();
    await card.locator('[data-menu-action="downvote"]').click();

    await expect(card.locator('.downvote-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(sentTo(api, 'POST', '/api/votes').map((r) => r.body)).toEqual([{ subjectKey: REM, vote: -1 }]);
  });
});

test.describe('homepage impression tracking', () => {
  test('given cards in view, then their impressions are recorded once, shown, and remembered for the session', async ({
    page,
  }) => {
    const api = await openHome(page, {
      'POST /api/impressions': (request) => {
        const keys = (request.body as { subjectKeys: string[] }).subjectKeys;
        return { json: { impressions: Object.fromEntries(keys.map((key) => [key, 1234])) } };
      },
    });

    await expect.poll(() => sentTo(api, 'POST', '/api/impressions').length).toBeGreaterThan(0);
    const sent = sentTo(api, 'POST', '/api/impressions').flatMap(
      (r) => (r.body as { subjectKeys: string[] }).subjectKeys,
    );
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent).size).toBe(sent.length);
    const pageKeys = await page
      .locator('.feed-card[data-engagement-key]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-engagement-key')));
    expect(sent.every((key) => pageKeys.includes(key))).toBe(true);

    await expect(cardsFor(page, sent[0]).first().locator('.impressions-count')).toHaveText('1.2K');
    const remembered = await page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]'), SEEN_STORAGE_KEY);
    expect(remembered).toEqual(expect.arrayContaining(sent));

    await page.reload();
    await expect.poll(() => sentTo(api, 'GET', '/api/votes').length).toBe(2);
    await page.waitForTimeout(1000);
    const resent = sentTo(api, 'POST', '/api/impressions')
      .slice(1)
      .flatMap((r) => (r.body as { subjectKeys: string[] }).subjectKeys);
    expect(resent.filter((key) => sent.includes(key))).toEqual([]);
  });

  test('given a malformed seen list in the session, then impressions are still recorded', async ({ page }) => {
    await page.addInitScript((key) => sessionStorage.setItem(key, '{not json'), SEEN_STORAGE_KEY);
    const api = await openHome(page, {
      'POST /api/impressions': () => ({ json: { impressions: {} } }),
    });
    await expect.poll(() => sentTo(api, 'POST', '/api/impressions').length).toBeGreaterThan(0);
  });
});
