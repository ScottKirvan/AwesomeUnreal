import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CommunityStackItem } from '../src/lib/communityCollections.js';
import type { CommunityMemberEntry } from '../src/lib/membersDirectory.js';
import type { SavedProfileData } from '../src/lib/profilePage.js';
import type { CommunityReviewItem } from '../src/lib/reviews.js';
import { expect, test, type Page, type Route } from './pageErrors.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base });
});

test.afterAll(async () => {
  await site.close();
});

const DID = 'did:plc:cams1';

function member(overrides: Partial<CommunityMemberEntry> = {}): CommunityMemberEntry {
  return {
    did: DID,
    handle: 'cams.example.com',
    displayName: null,
    bio: null,
    avatarUrl: null,
    bannerUrl: null,
    websiteUrl: null,
    ueVersions: [],
    platforms: [],
    githubLogin: 'Fixture-Cams',
    isMaintainer: false,
    submittedCount: 0,
    updatedAt: '2026-12-20T12:00:00.000Z',
    ...overrides,
  };
}

function review(overrides: Partial<CommunityReviewItem> & Pick<CommunityReviewItem, 'atUri' | 'subjectUrl'>): CommunityReviewItem {
  return {
    authorDid: DID,
    authorHandle: 'cams.example.com',
    authorDisplayName: null,
    authorAvatarUrl: null,
    authorGithubLogin: 'Fixture-Cams',
    rating: null,
    title: null,
    body: 'Works fine.',
    ueVersion: null,
    compatStatus: null,
    platform: null,
    createdAt: '2026-12-20T12:00:00.000Z',
    resource: null,
    ...overrides,
  };
}

function stack(overrides: Partial<CommunityStackItem> & Pick<CommunityStackItem, 'atUri' | 'name'>): CommunityStackItem {
  return {
    authorDid: DID,
    authorHandle: 'cams.example.com',
    authorDisplayName: null,
    authorAvatarUrl: null,
    authorGithubLogin: 'Fixture-Cams',
    description: null,
    targetUeVersion: null,
    items: [],
    isPublic: true,
    createdAt: '2026-12-21T12:00:00.000Z',
    ...overrides,
  };
}

type Answer = { status?: number; json: unknown };

// Stands in for the Worker's GET /api/me, /api/members, /api/profile, /api/reviews and
// /api/stacks, answering in the shapes of worker/src/{auth,profile,reviews,stacks}/routes.ts.
async function stubApi(
  page: Page,
  options: {
    members?: CommunityMemberEntry[];
    profile?: SavedProfileData | null;
    reviews?: CommunityReviewItem[] | Answer;
    stacks?: CommunityStackItem[];
  },
) {
  const requested: string[] = [];
  await page.route(
    (url) => url.origin === site.origin && url.pathname.startsWith('/api/'),
    async (route: Route) => {
      const url = new URL(route.request().url());
      requested.push(`${url.pathname}${url.search}`);
      const answer = ((): Answer => {
        switch (url.pathname) {
          case '/api/me':
            return { json: { authenticated: false, user: null } };
          case '/api/members':
            return { json: { ok: true, members: options.members ?? [] } };
          case '/api/profile':
            return { json: { did: url.searchParams.get('did'), profile: options.profile ?? null, updatedAt: null } };
          case '/api/reviews':
            return Array.isArray(options.reviews) || options.reviews === undefined
              ? { json: { ok: true, reviews: options.reviews ?? [] } }
              : options.reviews;
          case '/api/stacks':
            return { json: { ok: true, stacks: options.stacks ?? [] } };
          default:
            return { status: 404, json: { error: 'not_found' } };
        }
      })();
      await route.fulfill({ status: answer.status ?? 200, json: answer.json });
    },
  );
  return requested;
}

const ownerPage = (page: Page) => page.goto(`${site.origin}${base}members/fixture-cams/`);
const stat = (page: Page, label: string) => page.locator('.stat-row', { has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd');
const reviewsSection = (page: Page) => page.locator('#mpv-reviews-section');
const stacksSection = (page: Page) => page.locator('#mpv-stacks-section');

test.describe('on a GitHub owner page', () => {
  test('given no member has claimed the owner, then the page stays unclaimed and no member data is fetched', async ({ page }) => {
    const requested = await stubApi(page, { members: [member({ githubLogin: 'someone-else' })] });
    await ownerPage(page);
    await page.waitForLoadState('networkidle');

    expect(requested).toContain('/api/members');
    await expect(page.locator('#owner-unclaimed-badge')).toBeVisible();
    await expect(page.locator('#mpv-display-name')).toHaveText('fixture-cams');
    expect(requested.filter((r) => !r.startsWith('/api/members') && !r.startsWith('/api/devrank-history'))).toEqual([]);
  });

  test('given the owner claimed their account with a saved profile, then the profile replaces the GitHub header details but keeps the GitHub handle', async ({ page }) => {
    await stubApi(page, {
      members: [member({ isMaintainer: true, submittedCount: 3 })],
      profile: {
        profileSource: 'custom',
        displayName: 'Cam Fixture',
        bio: 'Cameras all the way down.',
        bannerUrl: 'https://media.example.com/banner.webp',
        links: [
          { platform: 'youtube', label: 'Channel', url: 'https://youtube.com/@cams' },
          { platform: 'website', url: 'https://cams.example.com/' },
          { url: 'https://blog.example.com/' },
        ],
        ueVersions: ['5.5', '5.6'],
        platforms: ['Win64', 'Linux'],
        techStack: ['GAS', 'Niagara'],
      },
    });
    await ownerPage(page);

    await expect(page.locator('#owner-unclaimed-badge')).toBeHidden();
    await expect(page.locator('#mpv-display-name')).toHaveText('Cam Fixture');
    await expect(page.locator('#mpv-handle')).toHaveText('@fixture-cams');
    await expect(page.locator('#mpv-bio')).toHaveText('Cameras all the way down.');
    await expect(page.locator('#mpv-maintainer-badge')).toBeVisible();
    await expect(page.locator('#mpv-github-pill')).toHaveText('GitHub @Fixture-Cams');
    await expect(page.locator('#mpv-github-pill')).toHaveAttribute('href', 'https://github.com/Fixture-Cams');
    await expect(stat(page, 'Submitted')).toHaveText('3');
    expect(await page.locator('#mpv-hero-banner').evaluate((el) => el.style.backgroundImage)).toContain(
      'url("https://media.example.com/banner.webp")',
    );

    const pills = page.locator('#mpv-social-pills > a');
    await expect(pills.first()).toHaveText('GitHub');
    await expect(page.locator('#mpv-social-pills [data-mpv-dynamic-link]')).toHaveText(['Channel', 'website', 'https://blog.example.com/']);

    await expect(page.locator('#mpv-ue-chips a')).toHaveText(['5.5', '5.4', '5.6']);
    await expect(page.locator('#mpv-ue-chips a', { hasText: '5.6' })).toHaveAttribute('href', '/?ue=5.6');
    await expect(page.locator('#mpv-platform-chips .chip')).toHaveText(['Win64', 'Linux']);
    await expect(page.locator('#mpv-tech-stack-chips a')).toHaveText(['GAS', 'Niagara']);
    await expect(page.locator('#mpv-tech-stack-chips a', { hasText: 'GAS' })).toHaveAttribute('href', '/?q=GAS');
    await expect(page.locator('#mpv-topics-group')).toBeHidden();
    await expect(page.locator('#mpv-tech-card')).toBeVisible();
  });

  test('given a claimed owner has no saved display name, then the header name becomes their ATProto handle', async ({ page }) => {
    await stubApi(page, { members: [member()], profile: null });
    await ownerPage(page);

    await expect(page.locator('#owner-unclaimed-badge')).toBeHidden();
    await expect(page.locator('#mpv-display-name')).toHaveText('@cams.example.com');
    await expect(page.locator('#mpv-handle')).toHaveText('@fixture-cams');
    await expect(page.locator('#mpv-topic-chips a')).toHaveText(['third-person']);
    await expect(page.locator('#mpv-topics-group')).toBeVisible();
  });

  test('given a claimed owner whose saved avatar will not load, then their initials are shown instead', async ({ page }) => {
    await page.route('https://media.example.com/**', (route) => route.abort());
    await stubApi(page, {
      members: [member()],
      profile: { displayName: 'Cam Fixture', avatarUrl: 'https://media.example.com/avatar.webp' },
    });
    await ownerPage(page);

    await expect(page.locator('#mpv-avatar-fallback')).toBeVisible();
    await expect(page.locator('#mpv-avatar-fallback')).toHaveText('CF');
    await expect(page.locator('#mpv-avatar-img')).toBeHidden();
    await expect(page.locator('#mpv-avatar-img')).toHaveAttribute('src', 'https://media.example.com/avatar.webp');
  });

  test('given a claimed owner wrote reviews, then each is listed, linking to the catalog entry when the subject is listed', async ({ page }) => {
    const requested = await stubApi(page, {
      members: [member()],
      reviews: [
        review({
          atUri: `at://${DID}/org.awesomeunreal.review/1`,
          subjectUrl: 'https://github.com/fixture-cams/OrbitCameraKit',
          title: '  Smooth orbit  ',
          rating: 4.4,
          body: 'Great spring arms.',
          ueVersion: '5.5',
        }),
        review({
          atUri: `at://${DID}/org.awesomeunreal.review/2`,
          subjectUrl: 'https://gitlab.com/someone/unlisted-thing',
          rating: 0,
          title: null,
          body: 'Not in the catalog.',
        }),
      ],
    });
    await ownerPage(page);

    await expect(stat(page, 'Reviews')).toHaveText('2');
    await expect(reviewsSection(page)).toBeVisible();
    const cards = reviewsSection(page).locator('article');
    await expect(cards).toHaveCount(2);

    const listed = cards.nth(0);
    await expect(listed.locator('.collection-stars')).toHaveText('★★★★☆');
    await expect(listed.getByRole('link', { name: 'Smooth orbit' })).toHaveAttribute(
      'href',
      '/resources/fixture-cams-orbitcamerakit-d3a17a/#community-reviews',
    );
    await expect(listed.getByRole('link', { name: 'Published review on OrbitCameraKit →' })).toHaveAttribute(
      'href',
      '/resources/fixture-cams-orbitcamerakit-d3a17a/#community-reviews',
    );
    await expect(listed).toContainText('Great spring arms.');
    await expect(listed).toContainText('UE 5.5');
    await expect(listed).toContainText('Dec 20, 2026');

    const unlisted = cards.nth(1);
    await expect(unlisted.locator('.collection-stars')).toHaveCount(0);
    await expect(unlisted.locator('strong.collection-card-title')).toHaveText('Community Review');
    await expect(unlisted.getByRole('link', { name: 'gitlab.com/someone/unlisted-thing' })).toHaveAttribute(
      'href',
      'https://gitlab.com/someone/unlisted-thing',
    );
    expect(requested).toContain(`/api/reviews?authorDid=${encodeURIComponent(DID)}`);
  });

  test('given the reviews request fails, then the review count is 0 and no reviews section is shown', async ({ page }) => {
    await stubApi(page, { members: [member()], reviews: { status: 500, json: { error: 'internal_error' } } });
    const reviewsAnswered = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/reviews');
    await ownerPage(page);
    await reviewsAnswered;
    await page.waitForLoadState('networkidle');

    await expect(page.locator('#owner-unclaimed-badge')).toBeHidden();
    await expect(stat(page, 'Reviews')).toHaveText('0');
    await expect(reviewsSection(page)).toBeHidden();
  });

  test('given a claimed owner has public stacks, then each stack is listed with its items', async ({ page }) => {
    const requested = await stubApi(page, {
      members: [member()],
      stacks: [
        stack({
          atUri: `at://${DID}/org.awesomeunreal.stack/1`,
          name: 'Third-person kit',
          description: 'Everything for a TPS prototype.',
          targetUeVersion: '5.5',
          items: [{ subjectUrl: 'https://github.com/fixture-cams/OrbitCameraKit' }, { subjectUrl: 'https://example.com/tool' }],
        }),
        stack({ atUri: `at://${DID}/org.awesomeunreal.stack/2`, name: 'Empty for now' }),
      ],
    });
    await ownerPage(page);

    await expect(stat(page, 'Project Stacks')).toHaveText('2');
    const cards = stacksSection(page).locator('article');
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0).locator('.collection-card-title')).toHaveText('Third-person kit');
    await expect(cards.nth(0)).toContainText('UE 5.5');
    await expect(cards.nth(0)).toContainText('Everything for a TPS prototype.');
    await expect(cards.nth(0)).toContainText('Dec 21, 2026');
    await expect(cards.nth(0).locator('li a')).toHaveText(['github.com/fixture-cams/OrbitCameraKit', 'example.com/tool']);
    await expect(cards.nth(1).locator('li')).toHaveCount(0);
    expect(requested).toContain(`/api/stacks?authorDid=${encodeURIComponent(DID)}`);
  });

  test('given a review and a stack whose version is "UE5", then their badges say UE once', async ({ page }) => {
    await stubApi(page, {
      members: [member()],
      reviews: [
        review({
          atUri: `at://${DID}/org.awesomeunreal.review/1`,
          subjectUrl: 'https://github.com/fixture-cams/OrbitCameraKit',
          ueVersion: 'UE5',
        }),
      ],
      stacks: [stack({ atUri: `at://${DID}/org.awesomeunreal.stack/1`, name: 'Kit', targetUeVersion: 'UE5' })],
    });
    await ownerPage(page);

    await expect(reviewsSection(page).locator('.collection-badge', { hasText: 'UE' })).toHaveText(['UE5']);
    await expect(stacksSection(page).locator('.collection-badge', { hasText: 'UE' })).toHaveText(['UE5']);
  });

  test('given a claimed owner has no reviews or stacks, then neither section is shown and both counts are 0', async ({ page }) => {
    await stubApi(page, { members: [member()] });
    await ownerPage(page);
    await page.waitForLoadState('networkidle');

    await expect(page.locator('#owner-unclaimed-badge')).toBeHidden();
    await expect(stat(page, 'Reviews')).toHaveText('0');
    await expect(stat(page, 'Project Stacks')).toHaveText('0');
    await expect(reviewsSection(page)).toBeHidden();
    await expect(stacksSection(page)).toBeHidden();
    await expect(page.locator('#mpv-empty-public-card')).toBeHidden();
  });
});

test.describe("on another member's public profile", () => {
  test('given the member is linked to a GitHub owner in the catalog, then their maintained plugins are shown as cards with stats', async ({ page }) => {
    await stubApi(page, { members: [member({ githubLogin: 'fixture-fx', handle: 'fx.example.com' })] });
    await page.goto(`${site.origin}${base}profile/?did=${encodeURIComponent(DID)}`);

    const section = page.locator('#mpv-maintained-section');
    await expect(section).toBeVisible();
    const card = section.locator('article.card');
    await expect(card).toHaveCount(1);
    await expect(card.locator('.card-title')).toHaveText('LegacyWeatherFX');
    await expect(card.locator('.card-title')).toHaveAttribute('href', '/resources/fixture-fx-legacyweatherfx-5ed0c2/');
    await expect(card.locator('.card-top .badge')).toHaveText('★ 60');
    await expect(card.locator('.card-subline')).toHaveText('Mar 1, 2022');
    await expect(card.locator('.archived-ribbon')).toHaveText('ARCHIVED');
    await expect(card.locator('.card-desc')).toHaveText('Rain and snow particle effects, no longer maintained');
    await expect(card.locator('.card-badges > *')).toHaveText(['Effects', '4.26', 'Archived']);
    await expect(card.locator('.card-badges a', { hasText: 'Effects' })).toHaveAttribute('href', '/?category=effects');
    await expect(card.locator('.card-badges a[href*="moduleType="]')).toHaveCount(0);

    await expect(stat(page, 'Maintained')).toHaveText('1');
    await expect(stat(page, 'Total Stars')).toHaveText('★ 60');
    await expect(stat(page, 'Total Forks')).toHaveText('0');
    await expect(page.locator('#mpv-empty-public-card')).toBeHidden();
  });

  test('given a maintained plugin with a known module scope, then its card links that scope to the catalog filter', async ({ page }) => {
    await stubApi(page, { members: [member({ githubLogin: 'fixture-tools', handle: 'tools.example.com' })] });
    await page.goto(`${site.origin}${base}profile/?did=${encodeURIComponent(DID)}`);

    const card = page.locator('#mpv-maintained-section article.card');
    await expect(card.locator('.card-title')).toHaveText('BlueprintLinter');
    await expect(card.locator('.card-badges a', { hasText: 'editor' })).toHaveAttribute('href', '/?moduleType=editor');
  });

  test('given the member maintains nothing and has no reviews or stacks, then "Nothing published yet" is shown', async ({ page }) => {
    await stubApi(page, { members: [member({ githubLogin: null })] });
    await page.goto(`${site.origin}${base}profile/?did=${encodeURIComponent(DID)}`);

    await expect(page.locator('#mpv-empty-public-card')).toBeVisible();
    await expect(page.locator('#mpv-empty-public-card')).toContainText('Nothing published yet');
    await expect(page.locator('#mpv-maintained-section')).toBeHidden();
    await expect(stat(page, 'Maintained')).toHaveText('0');
    await expect(page.locator('#mpv-stat-stars-row')).toBeHidden();
  });
});
