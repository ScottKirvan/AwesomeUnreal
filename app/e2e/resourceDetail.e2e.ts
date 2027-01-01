import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { CommunityReviewItem } from '../src/lib/reviews.js';
import { expect, test } from './pageErrors.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const id = 'remremremre-remabilityutility-1fd781';

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test('given a plugin page, then the release shows only under the name and the maintainer and integration cards are gone', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}resources/${id}/`);
  await expect(page.locator('.detail-version')).toContainText('Version v1.2.0');
  await expect(page.getByRole('link', { name: /^Release v1\.2\.0$/ })).toHaveCount(0);
  await expect(page.locator('.author-stub')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Project Integration' })).toHaveCount(0);
});

test('given a plugin page, then the maintainer is listed first in the contributors card', async ({ page }) => {
  await page.goto(`${site.origin}${base}resources/${id}/`);
  const chips = page.locator('.contributors-panel .contributor-chip');
  await expect(chips.first()).toContainText('@RemRemRemRe');
  await expect(chips.first()).toContainText('Maintainer');
  await expect(chips).toHaveCount(2);
});

test('given a plugin page with a code review, when the periodic chit is followed, then the findings and uplugin summary are on /code-review/[id]/', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}resources/${id}/`);
  await expect(page.locator('#code-review-breakdown')).toHaveCount(0);
  await expect(page.locator('.cr-full-link')).toHaveCount(0);
  const chit = page.locator('.cr-periodic-chit');
  await expect(chit).toBeVisible();
  await chit.click();
  await expect(page).toHaveURL(new RegExp(`${base}code-review/${id}/$`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('RemAbilityUtility');
  await expect(page.locator('#code-review-summary-safety')).toHaveAttribute('open', '');
  await expect(page.locator('#code-review-summary-safety')).toContainText('Fixture warning finding');
  await expect(page.locator('#code-review-summary-quality')).not.toHaveAttribute('open', '');
  await expect(page.getByRole('link', { name: '← RemAbilityUtility' })).toHaveAttribute(
    'href',
    `${base}resources/${id}/`,
  );
});

test('given the score bars on the code review page, when one is clicked, then that bucket opens', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}code-review/${id}/`);
  await page.locator('.cr-bar-link[data-cr-bucket="quality"]').click();
  await expect(page).toHaveURL(new RegExp(`code-review/${id}/#code-review-summary-quality$`));
  await expect(page.locator('#code-review-summary-quality')).toHaveAttribute('open', '');
});

test('given the admin gate is closed, then the admin controls are on the plugin page and Badge Manager but hidden', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}resources/${id}/`);
  await expect(page.locator('#admin-refresh-btn')).toHaveCount(1);
  await expect(page.locator('#admin-refresh-btn')).toBeHidden();
  await expect(page.locator('#admin-code-review-btn')).toBeHidden();
  await page.goto(`${site.origin}${base}admin/badges/`);
  expect(await page.locator('.badge-save-btn').count()).toBeGreaterThan(0);
  await expect(page.locator('.badge-save-btn').first()).toBeHidden();
});

test('given a plugin nobody has reviewed, then the reviews section says so and shows no example reviews', async ({
  page,
}) => {
  await page.goto(`${site.origin}${base}resources/${id}/`);
  const reviews = page.locator('#community-reviews');
  await expect(reviews.locator('#reviews-empty')).toBeVisible();
  await expect(reviews.locator('#reviews-empty')).toContainText('No reviews yet');
  await expect(reviews.locator('.review-card')).toHaveCount(0);
  await expect(reviews).not.toContainText(/example/i);
});

test('given a community review tested on "UE5", then its version badge says UE once', async ({ page }) => {
  const review: CommunityReviewItem = {
    atUri: 'at://did:plc:a/org.awesomeunreal.review/1',
    authorDid: 'did:plc:a',
    authorHandle: 'alice.bsky.social',
    authorDisplayName: 'Alice',
    authorAvatarUrl: null,
    authorGithubLogin: null,
    subjectUrl: 'https://github.com/RemRemRemRe/RemAbilityUtility',
    rating: 4,
    title: 'Solid',
    body: 'Works.',
    ueVersion: 'UE5',
    compatStatus: 'works',
    platform: null,
    createdAt: '2026-12-20T10:00:00Z',
  };
  await page.route(
    (url) => url.pathname.endsWith('/api/reviews') && url.searchParams.has('subjectUrl'),
    (route) => route.fulfill({ json: { ok: true, reviews: [review] } }),
  );
  await page.goto(`${site.origin}${base}resources/${id}/`);

  await expect(page.locator('#community-reviews .review-meta .badge', { hasText: 'UE' })).toHaveText(['UE5']);
});
