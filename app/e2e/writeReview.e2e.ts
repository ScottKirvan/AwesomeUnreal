import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CommunityReviewItem, SubmitReviewPayload } from '../src/lib/reviews.js';
import { expect, test, type Page, type Route } from './pageErrors.js';
import { MEMBER_DID, SIGNED_OUT, sentTo, signedInAs, stubApi, type ApiAnswer, type MeBody } from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };

const ORBIT_ID = 'fixture-cams-orbitcamerakit-d3a17a';
const ORBIT_URL = 'https://github.com/fixture-cams/OrbitCameraKit';
const AT_URI = `at://${MEMBER_DID}/dev.awesomeunreal.review/3lreview1`;

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base });
});

test.afterAll(async () => {
  await site.close();
});

const writeReviewUrl = (query: Record<string, string> = {}) => {
  const search = new URLSearchParams(query).toString();
  return `${site.origin}${base}write-review/${search ? `?${search}` : ''}`;
};

const forOrbit = { id: ORBIT_ID, name: 'OrbitCameraKit', subjectUrl: ORBIT_URL };

// The 201 body POST /api/reviews answers with (worker/src/reviews/routes.ts): its review
// carries no author handle, display name, avatar or GitHub login.
type CreatedReview = Pick<
  CommunityReviewItem,
  'atUri' | 'authorDid' | 'subjectUrl' | 'rating' | 'title' | 'body' | 'ueVersion' | 'compatStatus' | 'platform' | 'createdAt'
>;
type ReviewCreatedBody = { ok: true; atUri: string; review: CreatedReview };

function created(payload: SubmitReviewPayload): ReviewCreatedBody {
  const review: CreatedReview = {
    atUri: AT_URI,
    authorDid: MEMBER_DID,
    subjectUrl: payload.subjectUrl,
    rating: payload.rating ?? null,
    title: payload.title ?? null,
    body: payload.body ?? null,
    ueVersion: payload.compatibility?.ueVersion ?? null,
    compatStatus: payload.compatibility?.status ?? null,
    platform: payload.compatibility?.platform ?? null,
    createdAt: '2026-12-31T12:00:00.000Z',
  };
  return { ok: true, atUri: AT_URI, review };
}

type ReviewReply = (payload: SubmitReviewPayload) => ApiAnswer;

const answerCreated: ReviewReply = (payload) => ({ status: 201, json: created(payload) });

/** Stub the API as the Worker answers this visitor; `review` answers POST /api/reviews. */
async function stubSite(page: Page, me: MeBody, review: ReviewReply = answerCreated) {
  const api = await stubApi(page, site.origin, {
    'GET /api/me': () => ({ json: me }),
    'POST /api/reviews': (request) => review(request.body as SubmitReviewPayload),
  });
  return { sent: () => sentTo(api, 'POST', '/api/reviews').map((request) => request.body) };
}

// Playwright runs the newest route first, so call this after openSignedIn; route.fallback() hands the request on to stubApi.
async function interceptPostReview(page: Page, handle: (route: Route) => Promise<void>) {
  await page.route(`${site.origin}${base}api/reviews`, async (route) => {
    if (route.request().method() === 'POST') await handle(route);
    else await route.fallback();
  });
}

async function openSignedIn(page: Page, query: Record<string, string> = forOrbit, review?: ReviewReply) {
  const stubbed = await stubSite(page, signedInAs(), review);
  await page.goto(writeReviewUrl(query));
  await expect(page.locator('#reviews-form')).toBeVisible();
  return stubbed;
}

const status = (page: Page) => page.locator('#review-form-status');
const post = (page: Page) => page.locator('#review-submit-btn').click();

test.describe('given a signed-out visitor on /write-review/', () => {
  test('when the page loads, then it asks them to sign in and hides the form', async ({ page }) => {
    await stubSite(page, SIGNED_OUT);
    await page.goto(writeReviewUrl(forOrbit));

    await expect(page.locator('#reviews-signin-prompt')).toBeVisible();
    await expect(page.locator('#reviews-form')).toBeHidden();
    await expect(page.locator('#write-review-target')).toHaveText(/Reviewing\s+OrbitCameraKit/);
  });

  test('when they press Sign in, then the Bluesky sign-in dialog opens with the handle field focused', async ({ page }) => {
    await stubSite(page, SIGNED_OUT);
    await page.goto(writeReviewUrl(forOrbit));

    await page.locator('#reviews-signin-btn').click();
    await expect(page.locator('#login-dialog')).toBeVisible();
    await expect(page.locator('#login-handle-input')).toBeFocused();
  });
});

test.describe('given a signed-in member on /write-review/', () => {
  test('when it is opened for a resource, then it names the resource, links its repository and back to its reviews, and needs no URL', async ({ page }) => {
    await openSignedIn(page);

    await expect(page.locator('#reviews-signin-prompt')).toBeHidden();
    await expect(page.locator('#write-review-target-name')).toHaveText('OrbitCameraKit');
    await expect(page.locator('#write-review-target-url')).toBeVisible();
    await expect(page.locator('#write-review-target-url')).toHaveAttribute('href', ORBIT_URL);
    await expect(page.locator('#write-review-back-link')).toHaveText('← Back to OrbitCameraKit');
    await expect(page.locator('#write-review-back-link')).toHaveAttribute('href', `${base}resources/${ORBIT_ID}/#community-reviews`);
    await expect(page.locator('#review-subject-url-field')).toBeHidden();
  });

  test('when it is opened with no resource, then it asks for the repository URL and links back to the catalog', async ({ page }) => {
    await openSignedIn(page, {});

    await expect(page.locator('#write-review-target')).toBeHidden();
    await expect(page.locator('#review-subject-url-field')).toBeVisible();
    await expect(page.locator('#write-review-back-link')).toHaveText('← Back to catalog');
    await expect(page.locator('#write-review-back-link')).toHaveAttribute('href', base.replace(/\/+$/, '') + '/');
  });

  test('when the subject is not an http(s) URL, then the name is shown but no repository link is', async ({ page }) => {
    await openSignedIn(page, { subjectUrl: 'javascript:alert(1)' });

    await expect(page.locator('#write-review-target-name')).toHaveText('javascript:alert(1)');
    await expect(page.locator('#write-review-target-url-wrap')).toBeHidden();
  });

  test('when they fill in every field and post, then the trimmed review is sent as JSON and the page returns to the resource reviews', async ({ page }) => {
    const contentTypes: Array<string | undefined> = [];
    const { sent } = await openSignedIn(page);
    await interceptPostReview(page, async (route) => {
      contentTypes.push(route.request().headers()['content-type']);
      await route.fallback();
    });

    await page.locator('#review-rating-input').selectOption('4');
    await page.locator('#review-title-input').fill('  Solid orbit camera  ');
    await page.locator('#review-body-input').fill('Dropped in and worked with the spring arm.');
    await page.locator('#review-ue-version-input').fill('5.5');
    await page.locator('#review-compat-status-input').selectOption('works');
    await page.locator('#review-platform-input').selectOption('Win64');
    await post(page);

    await page.waitForURL(`${site.origin}${base}resources/${ORBIT_ID}/#community-reviews`);
    expect(sent()).toEqual([
      {
        subjectUrl: ORBIT_URL,
        rating: 4,
        title: 'Solid orbit camera',
        body: 'Dropped in and worked with the spring arm.',
        compatibility: { ueVersion: '5.5', status: 'works', platform: 'Win64' },
      },
    ]);
    expect(contentTypes).toEqual(['application/json']);
  });

  test('when the post is in flight, then the button is disabled and the page says it is submitting', async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await openSignedIn(page, forOrbit, () => ({
      status: 403,
      json: { error: 'forbidden', message: 'Account is not permitted to write ATProto records' },
    }));
    await interceptPostReview(page, async (route) => {
      await held;
      await route.fallback();
    });

    await page.locator('#review-body-input').fill('Works.');
    await post(page);
    await expect(status(page)).toHaveText('Submitting…');
    await expect(page.locator('#review-submit-btn')).toBeDisabled();

    release();
    await expect(status(page)).toHaveText('Account is not permitted to write ATProto records');
    await expect(page.locator('#review-submit-btn')).toBeEnabled();
  });

  test('when they post only a compatibility report, then only the report is sent, without a platform', async ({ page }) => {
    const { sent } = await openSignedIn(page);

    await page.locator('#review-ue-version-input').fill('5.4');
    await page.locator('#review-compat-status-input').selectOption('needs-patch');
    await post(page);

    await page.waitForURL(`${site.origin}${base}resources/${ORBIT_ID}/#community-reviews`);
    expect(sent()).toEqual([{ subjectUrl: ORBIT_URL, compatibility: { ueVersion: '5.4', status: 'needs-patch' } }]);
  });

  test('when they type the repository URL themselves, then it is sent and the page returns to the catalog', async ({ page }) => {
    const { sent } = await openSignedIn(page, {});

    await page.locator('#review-subject-url-input').fill(ORBIT_URL);
    await page.locator('#review-rating-input').selectOption('5');
    await post(page);

    await page.waitForURL(`${site.origin}${base}`);
    expect(sent()).toEqual([{ subjectUrl: ORBIT_URL, rating: 5 }]);
  });

  test('when they post with nothing filled in, then it asks for content and sends nothing', async ({ page }) => {
    const { sent } = await openSignedIn(page);

    await page.locator('#review-body-input').fill('   ');
    await post(page);

    await expect(status(page)).toHaveText('Please add a rating, review text, or compatibility report before submitting.');
    expect(sent()).toEqual([]);
  });

  for (const [partial, fill] of [
    ['only a UE version', async (page: Page) => page.locator('#review-ue-version-input').fill('5.5')],
    ['only a compatibility status', async (page: Page) => page.locator('#review-compat-status-input').selectOption('broken')],
    ['only a platform', async (page: Page) => page.locator('#review-platform-input').selectOption('Linux')],
  ] as const) {
    test(`when the compatibility report has ${partial}, then it asks for both version and status and sends nothing`, async ({ page }) => {
      const { sent } = await openSignedIn(page);

      await page.locator('#review-body-input').fill('Some notes.');
      await fill(page);
      await post(page);

      await expect(status(page)).toHaveText('Please provide both UE Version and Compatibility when adding a compatibility report.');
      expect(sent()).toEqual([]);
    });
  }

  test('when no repository URL is given, then it asks for one and sends nothing', async ({ page }) => {
    const { sent } = await openSignedIn(page, {});

    await page.locator('#review-rating-input').selectOption('3');
    await post(page);

    await expect(status(page)).toHaveText('Repository URL is required.');
    expect(sent()).toEqual([]);
  });

  test('when the Worker rejects the record, then the first validation issue is shown and the page stays', async ({ page }) => {
    await openSignedIn(page, forOrbit, () => ({
      status: 400,
      json: {
        error: 'validation_error',
        issues: [
          { path: 'body', message: 'UTF-8 byte length 3412 exceeds maxLength 3000' },
          { path: 'title', message: 'Grapheme count 101 exceeds maxGraphemes 100' },
        ],
      },
    }));

    await page.locator('#review-body-input').fill('Ünïcödé notes.');
    await post(page);

    await expect(status(page)).toHaveText('UTF-8 byte length 3412 exceeds maxLength 3000');
    await expect(page.locator('#review-posted-link')).toBeHidden();
    await expect(page).toHaveURL(writeReviewUrl(forOrbit));
  });

  test('when the session has ended, then the Worker message is shown', async ({ page }) => {
    await openSignedIn(page, forOrbit, () => ({ status: 401, json: { error: 'unauthenticated', message: 'Authentication required' } }));

    await page.locator('#review-rating-input').selectOption('2');
    await post(page);

    await expect(status(page)).toHaveText('Authentication required');
  });

  test('when the Worker fails without a JSON body, then a generic failure is shown', async ({ page }) => {
    await openSignedIn(page);
    await interceptPostReview(page, (route) => route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad gateway' }));

    await page.locator('#review-rating-input').selectOption('2');
    await post(page);

    await expect(status(page)).toHaveText('Failed to submit review.');
    await expect(page.locator('#review-submit-btn')).toBeEnabled();
  });

  test('when the network fails, then it says so and the review can be posted again', async ({ page }) => {
    let attempts = 0;
    const { sent } = await openSignedIn(page);
    await interceptPostReview(page, async (route) => {
      if (++attempts === 1) await route.abort('connectionrefused');
      else await route.fallback();
    });

    await page.locator('#review-rating-input').selectOption('5');
    await post(page);
    await expect(status(page)).toHaveText('Network error while submitting review.');

    await post(page);
    await page.waitForURL(`${site.origin}${base}resources/${ORBIT_ID}/#community-reviews`);
    expect(attempts).toBe(2);
    expect(sent()).toEqual([{ subjectUrl: ORBIT_URL, rating: 5 }]);
  });
});
