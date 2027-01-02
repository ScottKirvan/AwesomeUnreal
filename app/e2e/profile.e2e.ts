import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ActivityResponse, ApiKeyMetadata } from '../src/lib/accountClient.js';
import type {
  CommunityFeedItem,
  CommunityStackItem,
  DiscordWebhookItem,
  WatchItem,
  WatchNotificationItem,
} from '../src/lib/communityCollections.js';
import type { CommunityMemberEntry } from '../src/lib/membersDirectory.js';
import type { SavedProfileData } from '../src/lib/profilePage.js';
import type { CommunityReviewItem } from '../src/lib/reviews.js';
import { expect, test, type Page } from './pageErrors.js';
import {
  MEMBER_DID,
  SIGNED_OUT,
  sentTo,
  setSignedInHint,
  signedInAs,
  stubApi,
  type ApiHandlers,
  type MeBody,
} from './signedInApi.js';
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

// OrbitCameraKit in worker/test/fixtures/app-public/catalog.json, owned by fixture-cams.
const ORBIT = {
  id: 'fixture-cams-orbitcamerakit-d3a17a',
  name: 'OrbitCameraKit',
  subjectUrl: 'https://github.com/fixture-cams/OrbitCameraKit',
};
const UNLISTED_URL = 'https://github.com/someone/not-in-catalog';

const GITHUB_LINK = { githubUserId: '9001', githubLogin: 'fixture-cams', verifiedAt: '2026-12-01T00:00:00.000Z' };

const SAVED: SavedProfileData = {
  $type: 'org.awesomeunreal.profile',
  profileSource: 'custom',
  displayName: 'Cam Maker',
  bio: 'I make cameras.',
  ueVersions: ['5.5'],
  platforms: ['Win64'],
  techStack: ['C++'],
  links: [{ platform: 'website', label: 'Blog', url: 'https://cam.example.com' }],
  updatedAt: '2026-12-20T10:00:00.000Z',
};

const member = (overrides: Partial<CommunityMemberEntry> = {}): CommunityMemberEntry => ({
  did: MEMBER_DID,
  handle: 'dev.example.com',
  displayName: 'Cam Maker',
  bio: null,
  avatarUrl: null,
  bannerUrl: null,
  websiteUrl: null,
  ueVersions: [],
  platforms: [],
  githubLogin: 'fixture-cams',
  isMaintainer: true,
  submittedCount: 3,
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...overrides,
});

const review = (overrides: Partial<CommunityReviewItem> = {}): CommunityReviewItem => ({
  atUri: `at://${MEMBER_DID}/org.awesomeunreal.review/r1`,
  authorDid: MEMBER_DID,
  authorHandle: 'dev.example.com',
  authorDisplayName: 'Cam Maker',
  authorAvatarUrl: null,
  authorGithubLogin: 'fixture-cams',
  subjectUrl: ORBIT.subjectUrl,
  rating: 4,
  title: 'Solid orbit cameras',
  body: 'Works well in 5.5.',
  ueVersion: '5.5',
  compatStatus: 'works',
  platform: 'Win64',
  createdAt: '2026-12-15T12:00:00.000Z',
  ...overrides,
});

const stack = (overrides: Partial<CommunityStackItem> = {}): CommunityStackItem => ({
  atUri: `at://${MEMBER_DID}/org.awesomeunreal.stack/s1`,
  authorDid: MEMBER_DID,
  authorHandle: 'dev.example.com',
  authorDisplayName: 'Cam Maker',
  authorAvatarUrl: null,
  authorGithubLogin: 'fixture-cams',
  name: 'Third-person kit',
  description: 'Cameras and more',
  targetUeVersion: '5.5',
  items: [{ subjectUrl: ORBIT.subjectUrl }, { subjectUrl: UNLISTED_URL }],
  isPublic: true,
  createdAt: '2026-12-16T12:00:00.000Z',
  ...overrides,
});

const watch = (subjectUrl: string): WatchItem => ({
  atUri: `at://${MEMBER_DID}/org.awesomeunreal.watch/${encodeURIComponent(subjectUrl)}`,
  subjectUrl,
  createdAt: '2026-12-17T12:00:00.000Z',
  authorDid: MEMBER_DID,
});

const NOTIFICATION: WatchNotificationItem = {
  id: 'release:1',
  kind: 'release',
  subjectUrl: ORBIT.subjectUrl,
  resourceId: ORBIT.id,
  resourceName: ORBIT.name,
  title: 'OrbitCameraKit v2.0',
  detail: 'New release published.',
  timestamp: '2026-12-18T12:00:00.000Z',
  url: 'https://github.com/fixture-cams/OrbitCameraKit/releases/tag/v2.0',
};

const ACTIVITY: ActivityResponse = {
  ok: true,
  days: [{ date: '2026-12-18', visitCount: 2, apiCount: 1, total: 3 }],
  currentStreak: 1,
  longestStreak: 4,
  feed: [
    { id: 'review:1', kind: 'review', title: 'Reviewed a resource', subjectUrl: ORBIT.subjectUrl, createdAt: '2026-12-15T12:00:00.000Z' },
    { id: 'watch:1', kind: 'watch', title: 'Added to Watchlist / Bookmarks', subjectUrl: UNLISTED_URL, createdAt: '2026-12-17T12:00:00.000Z' },
  ],
};

const apiKey = (overrides: Partial<ApiKeyMetadata> = {}): ApiKeyMetadata => ({
  id: 'key-1',
  label: 'Local MCP',
  keyPrefix: 'au_abc12',
  createdAt: '2026-12-10T12:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
  ...overrides,
});

interface Account {
  me: MeBody;
  saved: SavedProfileData | null;
  members: CommunityMemberEntry[];
  reviews: CommunityReviewItem[];
  stacks: CommunityStackItem[];
  watches: WatchItem[];
  notifications: WatchNotificationItem[];
  keys: ApiKeyMetadata[];
  feeds: CommunityFeedItem[];
  webhooks: DiscordWebhookItem[];
}

function account(overrides: Partial<Account> = {}): Account {
  return {
    me: signedInAs({ as: 'maintainer', githubLink: GITHUB_LINK }),
    saved: SAVED,
    members: [member()],
    reviews: [review()],
    stacks: [stack(), stack({ atUri: `at://${MEMBER_DID}/org.awesomeunreal.stack/s2`, name: 'Secret kit', isPublic: false, items: [] })],
    watches: [watch(ORBIT.subjectUrl)],
    notifications: [NOTIFICATION],
    keys: [apiKey()],
    feeds: [],
    webhooks: [],
    ...overrides,
  };
}

// Answers as the Worker does for the account's own DID; other DIDs have nothing.
function accountApi(state: Account, extra: ApiHandlers = {}): ApiHandlers {
  const ownDid = state.me.authenticated ? state.me.user.did : '';
  return {
    'GET /api/me': () => ({ json: state.me }),
    'GET /api/profile': ({ query }) => {
      const did = query.get('did') ?? ownDid;
      return { json: { did, profile: did === ownDid ? state.saved : null, updatedAt: null } };
    },
    'GET /api/members': () => ({ json: { ok: true, members: state.members } }),
    'GET /api/reviews': ({ query }) => ({
      json: { ok: true, reviews: state.reviews.filter((r) => r.authorDid === query.get('authorDid')) },
    }),
    'GET /api/stacks': ({ query }) => ({
      json: {
        ok: true,
        stacks: state.stacks.filter(
          (s) => s.authorDid === query.get('authorDid') && (s.isPublic !== false || query.get('includePrivate') === '1'),
        ),
      },
    }),
    'GET /api/watch': ({ query }) => ({
      json:
        query.get('notifications') === '1'
          ? { ok: true, watches: state.watches, notifications: state.notifications }
          : { ok: true, watches: state.watches },
    }),
    'POST /api/activity/ping': () => ({
      json: { ok: true, date: '2026-12-18', visitCount: 3, apiCount: 1, total: 4 },
    }),
    'GET /api/activity': () => ({ json: ACTIVITY }),
    'GET /api/keys': () => ({ json: { ok: true, keys: state.keys } }),
    'GET /api/feeds': () => ({ json: { ok: true, feeds: state.feeds } }),
    'GET /api/webhooks/discord': () => ({ json: { ok: true, webhooks: state.webhooks } }),
    ...extra,
  };
}

async function openProfile(page: Page, handlers: ApiHandlers, query = '') {
  await setSignedInHint(page, site.origin);
  const stubbed = await stubApi(page, site.origin, handlers);
  await page.goto(`${site.origin}${base}profile/${query}`);
  return stubbed;
}

// The keys list is the last thing the signed-in shell fills in.
async function openOwnProfile(page: Page, state: Account, extra: ApiHandlers = {}, query = '') {
  const stubbed = await openProfile(page, accountApi(state, extra), query);
  await expect(page.locator('#mpv-display-name')).toHaveText('Cam Maker');
  await expect(page.locator('#activity-longest-streak')).toHaveText('4 days');
  return stubbed;
}

const nav = (page: Page, name: string) => page.locator('#profile-account-nav').getByRole('button', { name, exact: true });
const view = (page: Page, name: string) => page.locator(`.account-view[data-account-view="${name}"]`);

test.describe('given a signed-out visitor on /profile/', () => {
  test('when the page loads, then it asks them to sign in and shows no account menu', async ({ page }) => {
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/`);

    await expect(page.getByRole('heading', { name: 'Sign in with ATProto to view your profile' })).toBeVisible();
    await expect(page.locator('#profile-loading')).toBeHidden();
    await expect(page.locator('#profile-authenticated')).toBeHidden();
    await expect(page.locator('#profile-account-nav')).toBeHidden();
    await expect(page.getByRole('link', { name: '← Back to Catalog' })).toBeVisible();
  });

  test('when they press Sign in with ATProto, then the login dialog opens', async ({ page }) => {
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/`);

    await page.locator('#profile-signin-btn').click();
    await expect(page.locator('#login-dialog')).toBeVisible();
    await expect(page.locator('#login-handle-input')).toBeFocused();
  });

  test('when the sign-in hint cookie is stale, then the pre-painted account shell is replaced by the sign-in prompt', async ({ page }) => {
    await openProfile(page, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });

    await expect(page.locator('#profile-unauthenticated')).toBeVisible();
    await expect(page.locator('#profile-authenticated')).toBeHidden();
    await expect(page.locator('#profile-account-nav')).toBeHidden();
    await expect(page.locator('#profile-top-bar')).toBeVisible();
  });
});

test.describe('given a signed-in maintainer on /profile/', () => {
  test('when the page loads, then their public profile shows their saved details, plugins and counts', async ({ page }) => {
    await openOwnProfile(page, account());

    await expect(page.locator('#profile-unauthenticated')).toBeHidden();
    await expect(page.locator('#profile-account-nav')).toBeVisible();
    await expect(view(page, 'public')).toBeVisible();
    await expect(nav(page, 'Public Profile')).toHaveAttribute('aria-current', 'page');

    await expect(page.locator('#mpv-handle')).toHaveText('@dev.example.com');
    await expect(page.locator('#mpv-bio')).toHaveText('I make cameras.');
    await expect(page.locator('#mpv-github-pill')).toHaveText('GitHub @fixture-cams');
    await expect(page.locator('#mpv-github-pill')).toHaveAttribute('href', 'https://github.com/fixture-cams');
    await expect(page.locator('#mpv-maintainer-badge')).toBeVisible();
    await expect(page.locator('#mpv-social-pills [data-mpv-dynamic-link]')).toHaveText(['Blog']);
    await expect(page.locator('#mpv-tech-stack-chips a')).toHaveText(['C++']);
    await expect(page.locator('#mpv-platform-chips .chip')).toHaveText(['Win64']);

    await expect(page.locator('#mpv-plugins-grid .card-title')).toHaveText([ORBIT.name]);
    await expect(page.locator('#mpv-plugins-grid .card-title')).toHaveAttribute('href', `/resources/${ORBIT.id}/`);
    await expect(page.locator('#mpv-stat-maintained')).toHaveText('1');
    await expect(page.locator('#mpv-stat-stars')).toHaveText('★ 40');
    await expect(page.locator('#mpv-stat-submitted')).toHaveText('3');
    await expect(page.locator('#mpv-stat-reviews')).toHaveText('1');
    await expect(page.locator('#mpv-stat-stacks')).toHaveText('1');

    await expect(page.locator('#mpv-reviews-list .collection-card-title')).toHaveText(['Solid orbit cameras']);
    await expect(page.locator('#mpv-stacks-list .collection-card-title')).toHaveText(['Third-person kit']);
    await expect(page.locator('#mpv-empty-public-card')).toBeHidden();
  });

  test('when they have no GitHub link and no maintainer role, then Resources & Plugins is not offered', async ({ page }) => {
    await openOwnProfile(page, account({ me: signedInAs(), members: [member({ githubLogin: null, isMaintainer: false })] }));

    await expect(nav(page, 'Resources & Plugins')).toBeHidden();
    await expect(page.locator('#mpv-github-pill')).toBeHidden();
    await expect(page.locator('#mpv-maintained-section')).toBeHidden();
    await expect(page.locator('#mpv-stat-maintained')).toHaveText('0');
  });

  test('when they pick a menu item, then only that view shows and the address records it', async ({ page }) => {
    await openOwnProfile(page, account());

    await nav(page, 'Settings').click();
    await expect(view(page, 'settings')).toBeVisible();
    await expect(view(page, 'public')).toBeHidden();
    await expect(nav(page, 'Settings')).toHaveAttribute('aria-current', 'page');
    await expect(nav(page, 'Public Profile')).not.toHaveAttribute('aria-current', 'page');
    expect(new URL(page.url()).searchParams.get('view')).toBe('settings');

    await nav(page, 'Public Profile').click();
    await expect(view(page, 'public')).toBeVisible();
    expect(new URL(page.url()).search).toBe('');
  });

  for (const name of ['edit', 'resources', 'stacks', 'bookmarks', 'watchlist', 'activity', 'settings']) {
    test(`when they open /profile/?view=${name}, then that view is the one shown`, async ({ page }) => {
      await openOwnProfile(page, account(), {}, `?view=${name}`);

      await expect(view(page, name)).toBeVisible();
      await expect(view(page, 'public')).toBeHidden();
    });
  }

  test('when they reload while on My Reviews (/profile/?view=reviews), then My Reviews is still the view shown', async ({ page }) => {
    await openOwnProfile(page, account());
    await nav(page, 'My Reviews').click();
    expect(new URL(page.url()).searchParams.get('view')).toBe('reviews');

    await page.reload();
    await expect(page.locator('#activity-longest-streak')).toHaveText('4 days');

    await expect(view(page, 'reviews')).toBeVisible();
    await expect(view(page, 'public')).toBeHidden();
  });

  test('when they open Settings, then it shows the session identity', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=settings');

    await expect(page.locator('#settings-handle')).toHaveText('@dev.example.com');
    await expect(page.locator('#settings-did')).toHaveText(MEMBER_DID);
    await expect(page.locator('#settings-pds')).toHaveText('https://pds.example.com');
  });

  test('when they open Resources & Plugins, then each maintained plugin links to its workspace', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=resources');

    const row = page.locator('#maintainer-resources-list .maintainer-resource-row');
    await expect(row).toHaveText([ORBIT.name]);
    await expect(row).toHaveAttribute('href', `/profile/plugin/?id=${ORBIT.id}`);
    await expect(page.locator('#maintainer-resources-empty')).toBeHidden();
  });

  test('when they open My Reviews, then each review links to its listing and can be edited', async ({ page }) => {
    await openOwnProfile(page, account({ reviews: [review(), review({ atUri: 'at://x/r2', subjectUrl: UNLISTED_URL, title: null, rating: null })] }));
    await nav(page, 'My Reviews').click();

    const cards = page.locator('#my-reviews-list .collection-card');
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0).locator('.collection-stars')).toHaveText('★★★★☆');
    await expect(cards.nth(0).locator('a.collection-card-title')).toHaveAttribute('href', `/resources/${ORBIT.id}/#community-reviews`);
    await expect(cards.nth(0).getByRole('link', { name: 'Edit' })).toHaveAttribute('href', `/write-review/?id=${ORBIT.id}`);
    await expect(cards.nth(0).locator('.collection-badge')).toHaveText(['UE 5.5', 'works']);
    await expect(cards.nth(1).locator('strong.collection-card-title')).toHaveText('Community Review');
    await expect(cards.nth(1).getByRole('link', { name: 'Edit' })).toHaveCount(0);
    await expect(cards.nth(1).locator('.collection-link')).toHaveText('github.com/someone/not-in-catalog');
  });

  test('when they delete a review, then it is removed from My Reviews and the public count', async ({ page }) => {
    const state = account();
    const stubbed = await openOwnProfile(page, state, {
      'DELETE /api/reviews': ({ query }) => {
        state.reviews = state.reviews.filter((r) => r.atUri !== query.get('atUri'));
        return { json: { ok: true } };
      },
    });
    await nav(page, 'My Reviews').click();

    await page.locator('#my-reviews-list').getByRole('button', { name: 'Delete' }).click();

    await expect(page.locator('#my-reviews-empty')).toBeVisible();
    await expect(page.locator('#my-reviews-list')).toBeHidden();
    await expect(page.locator('#mpv-stat-reviews')).toHaveText('0');
    expect(sentTo(stubbed, 'DELETE', '/api/reviews').map((r) => r.query.get('atUri'))).toEqual([review().atUri]);
  });

  test('when deleting a review fails, then the review stays and Delete can be pressed again', async ({ page }) => {
    await openOwnProfile(page, account(), {
      'DELETE /api/reviews': () => ({ status: 500, json: { error: 'internal' } }),
    });
    await nav(page, 'My Reviews').click();

    await page.locator('#my-reviews-list').getByRole('button', { name: 'Delete' }).click();

    await expect(page.locator('#my-reviews-list').getByRole('button', { name: 'Delete' })).toBeEnabled();
    await expect(page.locator('#my-reviews-list .collection-card')).toHaveCount(1);
  });

  test('when they open My Stacks, then public and private stacks are listed with their pictures and actions', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=stacks');

    const rows = page.locator('#my-stacks-list .stack-list-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.stack-row-title-link')).toHaveText('Third-person kit');
    await expect(rows.nth(0).locator('.stack-row-title-link')).toHaveAttribute(
      'href',
      `/stacks/?stack=${encodeURIComponent(stack().atUri)}`,
    );
    await expect(rows.nth(0).locator('.collection-badge')).toHaveText(['Public', 'UE 5.5']);
    await expect(rows.nth(0).locator('.stack-row-slot')).toHaveCount(5);
    await expect(rows.nth(0).locator('.stack-row-slot img')).toHaveCount(1);
    await expect(rows.nth(0).locator('.collection-date')).toHaveText(/^2 items · Updated /);
    await expect(rows.nth(0).getByRole('button', { name: 'Make Private' })).toBeVisible();
    await expect(rows.nth(1).locator('.collection-badge')).toHaveText(['Private', 'UE 5.5']);
    await expect(rows.nth(1).getByRole('button', { name: 'Make Public' })).toBeVisible();
    await expect(rows.nth(1).locator('.collection-date')).toHaveText(/^0 items/);
  });

  test('when they create a stack, then it is posted and the lists refresh', async ({ page }) => {
    const state = account({ stacks: [] });
    const created = stack({ atUri: 'at://x/s9', name: 'Fresh kit', description: null, targetUeVersion: '5.7', items: [], isPublic: false });
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'POST /api/stacks': () => {
          state.stacks = [created];
          return { status: 201, json: { ok: true, atUri: created.atUri, stack: created } };
        },
      },
      '?view=stacks',
    );
    await expect(page.locator('#my-stacks-empty')).toBeVisible();

    await page.locator('#my-stack-name-input').fill('Fresh kit');
    await page.locator('#my-stack-ue-input').fill('5.7');
    await page.locator('#my-stack-public-input').uncheck();
    await page.getByRole('button', { name: 'Create Stack' }).click();

    await expect(page.locator('#my-stack-form-status')).toHaveText('Stack created!');
    await expect(page.locator('#my-stacks-list .stack-row-title-link')).toHaveText(['Fresh kit']);
    await expect(page.locator('#my-stack-name-input')).toHaveValue('');
    await expect(page.locator('#my-stack-public-input')).toBeChecked();
    expect(sentTo(stubbed, 'POST', '/api/stacks').map((r) => r.body)).toEqual([
      { name: 'Fresh kit', targetUeVersion: '5.7', isPublic: false, items: [] },
    ]);
  });

  test('when the Worker rejects a new stack, then its first issue is shown', async ({ page }) => {
    await openOwnProfile(
      page,
      account(),
      {
        'POST /api/stacks': () => ({
          status: 400,
          json: { error: 'validation_error', issues: [{ path: 'name', message: 'Grapheme count 120 exceeds maxGraphemes 100' }] },
        }),
      },
      '?view=stacks',
    );

    await page.locator('#my-stack-name-input').fill('x');
    await page.getByRole('button', { name: 'Create Stack' }).click();

    await expect(page.locator('#my-stack-form-status')).toHaveText('Grapheme count 120 exceeds maxGraphemes 100');
    await expect(page.getByRole('button', { name: 'Create Stack' })).toBeEnabled();
  });

  test('when they make a public stack private, then the change is sent and the row shows Private', async ({ page }) => {
    const state = account();
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'PATCH /api/stacks': ({ body }) => {
          const { atUri, isPublic } = body as { atUri: string; isPublic: boolean };
          state.stacks = state.stacks.map((s) => (s.atUri === atUri ? { ...s, isPublic } : s));
          return { json: { ok: true, atUri, isPublic } };
        },
      },
      '?view=stacks',
    );

    await page.getByRole('button', { name: 'Make Private' }).click();

    await expect(page.locator('#my-stacks-list .stack-list-row').nth(0).locator('.collection-badge').first()).toHaveText('Private');
    await expect(page.getByRole('button', { name: 'Make Private' })).toHaveCount(0);
    await expect(page.locator('#mpv-stat-stacks')).toHaveText('0');
    expect(sentTo(stubbed, 'PATCH', '/api/stacks').map((r) => r.body)).toEqual([{ atUri: stack().atUri, isPublic: false }]);
  });

  test('when they delete a stack, then it leaves the list', async ({ page }) => {
    const state = account();
    await openOwnProfile(
      page,
      state,
      {
        'DELETE /api/stacks': ({ query }) => {
          state.stacks = state.stacks.filter((s) => s.atUri !== query.get('atUri'));
          return { json: { ok: true } };
        },
      },
      '?view=stacks',
    );

    await page.locator('#my-stacks-list .stack-list-row').nth(1).getByRole('button', { name: 'Delete' }).click();

    await expect(page.locator('#my-stacks-list .stack-row-title-link')).toHaveText(['Third-person kit']);
  });

  test('when they open Bookmarks and remove one, then the watch is deleted and the empty state shows', async ({ page }) => {
    const state = account();
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'DELETE /api/watch': ({ query }) => {
          state.watches = state.watches.filter((w) => w.subjectUrl !== query.get('subjectUrl'));
          return { json: { ok: true } };
        },
      },
      '?view=bookmarks',
    );

    const card = page.locator('#profile-bookmarks-list .collection-card');
    await expect(card.locator('.collection-link')).toHaveText('github.com/fixture-cams/OrbitCameraKit');
    await expect(card.locator('.collection-date')).toHaveText(/^Bookmarked /);

    await card.getByRole('button', { name: 'Remove' }).click();

    await expect(page.locator('#profile-bookmarks-empty')).toBeVisible();
    expect(sentTo(stubbed, 'DELETE', '/api/watch').map((r) => r.query.get('subjectUrl'))).toEqual([ORBIT.subjectUrl]);
  });

  test('when a member without staff access opens Watchlist, then notifications and watches show but no admin alerts', async ({ page }) => {
    const stubbed = await openOwnProfile(page, account(), {}, '?view=watchlist');

    const note = page.locator('#profile-watch-notifications-list .collection-card');
    await expect(note.locator('.badge')).toHaveText('Release');
    await expect(note.locator('.collection-title')).toHaveText('OrbitCameraKit v2.0');
    await expect(note.locator('.collection-title')).toHaveAttribute('href', NOTIFICATION.url!);
    await expect(note.locator('.collection-desc')).toHaveText('New release published.');
    await expect(page.locator('#profile-watches-list .collection-card').getByRole('button', { name: 'Unwatch' })).toBeVisible();
    await expect(page.locator('#profile-staff-feeds')).toBeHidden();
    await expect(page.locator('#profile-staff-webhooks')).toBeHidden();
    expect(sentTo(stubbed, 'GET', '/api/feeds')).toHaveLength(0);
    expect(sentTo(stubbed, 'GET', '/api/webhooks/discord')).toHaveLength(0);
  });

  test('when an ops account holding only the petitions scope opens Watchlist, then the feeds and webhooks its routes refuse are neither shown nor fetched', async ({ page }) => {
    const stubbed = await openOwnProfile(page, account({ me: signedInAs({ as: 'ops-petitions' }) }), {}, '?view=watchlist');

    await expect(page.locator('#profile-watches-list .collection-card').getByRole('button', { name: 'Unwatch' })).toBeVisible();
    await expect(page.locator('#profile-staff-feeds')).toBeHidden();
    await expect(page.locator('#profile-staff-webhooks')).toBeHidden();
    expect(sentTo(stubbed, 'GET', '/api/feeds')).toHaveLength(0);
    expect(sentTo(stubbed, 'GET', '/api/webhooks/discord')).toHaveLength(0);
  });

  test('when the Worker allows saved feeds but not Discord webhooks, then only the Saved Feeds section is shown and fetched', async ({ page }) => {
    const editor = signedInAs({ as: 'editor' });
    const me = editor.user ? { ...editor, user: { ...editor.user, can: { ...editor.user.can, 'webhook:manage': false } } } : editor;
    const stubbed = await openOwnProfile(page, account({ me }), {}, '?view=watchlist');

    await expect(page.locator('#profile-staff-feeds')).toBeVisible();
    await expect(page.locator('#profile-staff-webhooks')).toBeHidden();
    expect(sentTo(stubbed, 'GET', '/api/feeds')).toHaveLength(1);
    expect(sentTo(stubbed, 'GET', '/api/webhooks/discord')).toHaveLength(0);
  });

  test('when an editor saves a feed and routes it to Discord, then both are created and listed', async ({ page }) => {
    const feed: CommunityFeedItem = {
      atUri: `at://${MEMBER_DID}/org.awesomeunreal.feed/f1`,
      authorDid: MEMBER_DID,
      authorHandle: 'dev.example.com',
      authorDisplayName: 'Cam Maker',
      authorAvatarUrl: null,
      authorGithubLogin: 'fixture-cams',
      name: 'Networking',
      description: null,
      query: { q: 'replication', ueVersions: ['5.5', '5.4'] },
      createdAt: '2026-12-18T12:00:00.000Z',
    };
    const webhook: DiscordWebhookItem = {
      id: 'wh-1',
      feedAtUri: feed.atUri,
      maskedUrl: 'https://discord.com/api/webhooks/123/…abcd',
      createdAt: '2026-12-18T12:05:00.000Z',
    };
    const state = account({ me: signedInAs({ as: 'editor', githubLink: GITHUB_LINK, roles: ['maintainer', 'editor'] }) });
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'POST /api/feeds': () => {
          state.feeds = [feed];
          return { status: 201, json: { ok: true, atUri: feed.atUri, feed } };
        },
        'POST /api/webhooks/discord': () => {
          state.webhooks = [webhook];
          return { status: 201, json: { ok: true, webhook } };
        },
      },
      '?view=watchlist',
    );
    await expect(page.locator('#profile-staff-feeds')).toBeVisible();
    await expect(page.locator('#profile-staff-webhooks')).toBeVisible();
    await expect(page.locator('#profile-feeds-empty')).toBeVisible();

    await page.locator('#feed-name-input').fill('Networking');
    await page.locator('#feed-query-input').fill('replication');
    await page.locator('#feed-ue-input').fill('5.5, 5.4');
    await page.getByRole('button', { name: 'Save Feed' }).click();

    await expect(page.locator('#feed-form-status')).toHaveText('Saved feed created!');
    await expect(page.locator('#profile-feeds-list .collection-card-title')).toHaveText(['Networking']);
    await expect(page.locator('#profile-feeds-list .collection-badge')).toHaveText(['q: replication', 'UE 5.5, UE 5.4']);

    await page.locator('#webhook-url-input').fill('https://discord.com/api/webhooks/123/secretabcd');
    await page.locator('#webhook-feed-select').selectOption({ label: 'Networking' });
    await page.getByRole('button', { name: 'Add Webhook' }).click();

    await expect(page.locator('#webhook-form-status')).toHaveText('Discord webhook added!');
    await expect(page.locator('#profile-webhooks-list .mono-value')).toHaveText(webhook.maskedUrl);
    await expect(page.locator('#profile-webhooks-list .collection-badge')).toHaveText('Feed: Networking');
    expect(sentTo(stubbed, 'POST', '/api/feeds').map((r) => r.body)).toEqual([
      { name: 'Networking', query: { q: 'replication', ueVersions: ['5.5', '5.4'] } },
    ]);
    expect(sentTo(stubbed, 'POST', '/api/webhooks/discord').map((r) => r.body)).toEqual([
      { webhookUrl: 'https://discord.com/api/webhooks/123/secretabcd', feedAtUri: feed.atUri },
    ]);
  });

  test('when their review, stack and saved feed name versions such as "UE5", then each badge says UE once', async ({ page }) => {
    const feed: CommunityFeedItem = {
      atUri: `at://${MEMBER_DID}/org.awesomeunreal.feed/f1`,
      authorDid: MEMBER_DID,
      authorHandle: 'dev.example.com',
      authorDisplayName: 'Cam Maker',
      authorAvatarUrl: null,
      authorGithubLogin: 'fixture-cams',
      name: 'Labels',
      description: null,
      query: { ueVersions: ['UE5', '5.4'] },
      createdAt: '2026-12-18T12:00:00.000Z',
    };
    await openOwnProfile(
      page,
      account({
        me: signedInAs({ as: 'editor', githubLink: GITHUB_LINK, roles: ['maintainer', 'editor'] }),
        reviews: [review({ ueVersion: 'UE5' })],
        stacks: [stack({ targetUeVersion: 'UE5' })],
        feeds: [feed],
      }),
      {},
      '?view=reviews',
    );

    await expect(page.locator('#my-reviews-list .collection-badge', { hasText: 'UE' })).toHaveText(['UE5']);
    await nav(page, 'My Stacks').click();
    await expect(page.locator('#my-stacks-list .collection-badge', { hasText: 'UE' })).toHaveText(['UE5']);
    await nav(page, 'Watchlist').click();
    await expect(page.locator('#profile-feeds-list .collection-badge')).toHaveText(['UE5, UE 5.4']);
  });

  test('when they open Activity, then the visit is pinged and their streaks and feed show', async ({ page }) => {
    const stubbed = await openOwnProfile(page, account(), {}, '?view=activity');

    expect(sentTo(stubbed, 'POST', '/api/activity/ping')).toHaveLength(1);
    await expect(page.locator('#activity-current-streak')).toHaveText('1 day');
    await expect(page.locator('#activity-longest-streak')).toHaveText('4 days');
    await expect(page.locator('#activity-streak-grid .streak-cell')).toHaveCount(364);
    const items = page.locator('#activity-feed-list .collection-card');
    await expect(items.locator('.badge')).toHaveText(['review', 'watch']);
    await expect(items.nth(0).locator('.collection-link')).toHaveText(`Published review on ${ORBIT.name} →`);
    await expect(items.nth(1).locator('.collection-link')).toHaveText('github.com/someone/not-in-catalog');
  });

  test('when they generate an API key, then its secret is shown once and the key is listed', async ({ page }) => {
    const state = account({ keys: [] });
    const created = apiKey({ id: 'key-2', label: 'CI bot', keyPrefix: 'au_new99' });
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'POST /api/keys': () => {
          state.keys = [created];
          return { status: 201, json: { ok: true, key: created, secret: 'au_new99_secret' } };
        },
      },
      '?view=settings',
    );
    await expect(page.locator('#api-keys-empty')).toBeVisible();

    await page.locator('#api-key-label-input').fill('CI bot');
    await page.getByRole('button', { name: 'Generate API Key' }).click();

    await expect(page.locator('#api-key-form-status')).toHaveText('API key generated.');
    await expect(page.locator('#api-key-secret-banner')).toBeVisible();
    await expect(page.locator('#api-key-secret-value')).toHaveText('au_new99_secret');
    const card = page.locator('#api-keys-list .collection-card');
    await expect(card.locator('.collection-title')).toHaveText('CI bot');
    await expect(card.locator('.mono-value')).toHaveText('au_new99…');
    await expect(card.locator('.badge')).toHaveText('Active');
    expect(sentTo(stubbed, 'POST', '/api/keys').map((r) => r.body)).toEqual([{ label: 'CI bot' }]);
  });

  test('when generating an API key is refused, then the Worker message is shown and no secret appears', async ({ page }) => {
    await openOwnProfile(
      page,
      account(),
      { 'POST /api/keys': () => ({ status: 403, json: { error: 'account_suspended', message: 'This account is suspended.' } }) },
      '?view=settings',
    );

    await page.locator('#api-key-label-input').fill('CI bot');
    await page.getByRole('button', { name: 'Generate API Key' }).click();

    await expect(page.locator('#api-key-form-status')).toHaveText('This account is suspended.');
    await expect(page.locator('#api-key-secret-banner')).toBeHidden();
  });

  test('when they revoke a key, then it is shown as revoked with no actions', async ({ page }) => {
    const state = account();
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'DELETE /api/keys': ({ query }) => {
          const revokedAt = '2026-12-19T12:00:00.000Z';
          state.keys = state.keys.map((k) => (k.id === query.get('id') ? { ...k, revokedAt } : k));
          return { json: { ok: true, id: query.get('id'), revokedAt } };
        },
      },
      '?view=settings',
    );

    await page.getByRole('button', { name: 'Revoke' }).click();

    const card = page.locator('#api-keys-list .collection-card');
    await expect(card.locator('.badge')).toHaveText('Revoked');
    await expect(card.getByRole('button')).toHaveCount(0);
    await expect(card.locator('.collection-date')).toHaveText(/ · Revoked /);
    expect(sentTo(stubbed, 'DELETE', '/api/keys').map((r) => r.query.get('id'))).toEqual(['key-1']);
  });

  test('when they reissue a key, then the new secret is shown', async ({ page }) => {
    const stubbed = await openOwnProfile(
      page,
      account(),
      { 'POST /api/keys': () => ({ status: 201, json: { ok: true, key: apiKey({ id: 'key-3' }), secret: 'au_reissued' } }) },
      '?view=settings',
    );

    await page.getByRole('button', { name: 'Reissue' }).click();

    await expect(page.locator('#api-key-secret-value')).toHaveText('au_reissued');
    expect(sentTo(stubbed, 'POST', '/api/keys').map((r) => r.body)).toEqual([{ label: 'Local MCP', reissueId: 'key-1' }]);
  });

  test('when they sign out, then the session is ended and they are taken home', async ({ page }) => {
    const logouts: string[] = [];
    await page.route(`${site.origin}/oauth/logout`, async (route) => {
      logouts.push(route.request().method());
      await route.fulfill({ json: { ok: true } });
    });
    await openOwnProfile(page, account());

    await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
    await page.waitForURL(`${site.origin}${base}`);

    expect(logouts).toEqual(['POST']);
  });
});

test.describe("given someone viewing another member's /profile/?did=", () => {
  const OTHER_DID = 'did:plc:other1';

  test('when the page loads, then it shows that member publicly without the account menu', async ({ page }) => {
    const other = member({ did: OTHER_DID, handle: 'other.example.com', githubLogin: 'fixture-cams', submittedCount: 7 });
    const stubbed = await stubApi(page, site.origin, {
      ...accountApi(account({ me: SIGNED_OUT, members: [other] })),
      'GET /api/profile': ({ query }) => ({
        json: { did: query.get('did'), profile: { displayName: 'Other Person', bio: 'Hi.' }, updatedAt: null },
      }),
      'GET /api/reviews': () => ({ json: { ok: true, reviews: [review({ authorDid: OTHER_DID })] } }),
      'GET /api/stacks': () => ({ json: { ok: true, stacks: [] } }),
    });
    await page.goto(`${site.origin}${base}profile/?did=${encodeURIComponent(OTHER_DID)}`);

    await expect(page.locator('#mpv-display-name')).toHaveText('Other Person');
    await expect(page.locator('#mpv-handle')).toHaveText('@other.example.com');
    await expect(page.locator('#mpv-bio')).toHaveText('Hi.');
    await expect(page.locator('#mpv-stat-submitted')).toHaveText('7');
    await expect(page.locator('#mpv-maintainer-badge')).toBeVisible();
    await expect(page.locator('#mpv-plugins-grid .card-title')).toHaveText([ORBIT.name]);
    await expect(page.locator('#mpv-stat-reviews')).toHaveText('1');
    await expect(page.locator('#profile-unauthenticated')).toBeHidden();
    await expect(page.locator('#profile-account-nav')).toBeHidden();
    await expect(page.locator('#profile-top-bar')).toBeVisible();
    expect(sentTo(stubbed, 'GET', '/api/profile').map((r) => r.query.get('did'))).toEqual([OTHER_DID]);
  });

  test('when the DID is the viewer\'s own, then the account menu is offered as on /profile/', async ({ page }) => {
    await openProfile(page, accountApi(account()), `?did=${encodeURIComponent(MEMBER_DID)}`);

    await expect(page.locator('#mpv-display-name')).toHaveText('Cam Maker');
    await expect(page.locator('#profile-account-nav')).toBeVisible();
    await expect(nav(page, 'Resources & Plugins')).toBeVisible();
    await expect(page.locator('#activity-longest-streak')).toHaveText('4 days');
  });

  test("when the DID is the viewer's own and they open My Reviews, then their reviews are listed", async ({ page }) => {
    await openProfile(page, accountApi(account()), `?did=${encodeURIComponent(MEMBER_DID)}`);
    await expect(page.locator('#mpv-stat-reviews')).toHaveText('1');
    await expect(page.locator('#activity-longest-streak')).toHaveText('4 days');

    await nav(page, 'My Reviews').click();

    await expect(page.locator('#my-reviews-list .collection-card')).toHaveCount(1);
    await expect(page.locator('#my-reviews-empty')).toBeHidden();
  });
});

test.describe('given a signed-in member on /profile/, more of the account views', () => {
  const FEED: CommunityFeedItem = {
    atUri: `at://${MEMBER_DID}/org.awesomeunreal.feed/f1`,
    authorDid: MEMBER_DID,
    authorHandle: 'dev.example.com',
    authorDisplayName: 'Cam Maker',
    authorAvatarUrl: null,
    authorGithubLogin: 'fixture-cams',
    name: 'Networking',
    description: null,
    query: {},
    createdAt: '2026-12-18T12:00:00.000Z',
  };
  const webhookItem = (overrides: Partial<DiscordWebhookItem> = {}): DiscordWebhookItem => ({
    id: 'wh-1',
    feedAtUri: null,
    maskedUrl: 'https://discord.com/api/webhooks/123/…abcd',
    createdAt: '2026-12-18T12:05:00.000Z',
    ...overrides,
  });
  const EDITOR = signedInAs({ as: 'editor', githubLink: GITHUB_LINK, roles: ['maintainer', 'editor'] });

  test('when they press Edit Profile in Settings, then the editor view shows and the address records it', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=settings');

    await view(page, 'settings').getByRole('button', { name: 'Edit Profile' }).click();

    await expect(view(page, 'edit')).toBeVisible();
    await expect(view(page, 'settings')).toBeHidden();
    await expect(nav(page, 'Edit Profile')).toHaveAttribute('aria-current', 'page');
    expect(new URL(page.url()).searchParams.get('view')).toBe('edit');
  });

  test('when the session has no handle or PDS, then Settings shows a dash and no PDS row', async ({ page }) => {
    await openOwnProfile(page, account({ me: signedInAs({ handle: '', pdsUrl: '', githubLink: GITHUB_LINK }) }), {}, '?view=settings');

    await expect(page.locator('#settings-handle')).toHaveText('—');
    await expect(page.locator('#settings-did')).toHaveText(MEMBER_DID);
    await expect(page.locator('#settings-pds-row')).toBeHidden();
  });

  test('when a maintainer has no linked plugins, then Resources & Plugins is offered with its empty state', async ({ page }) => {
    await openOwnProfile(page, account({ me: signedInAs({ as: 'maintainer' }) }), {}, '?view=resources');

    await expect(nav(page, 'Resources & Plugins')).toBeVisible();
    await expect(page.locator('#maintainer-resources-list')).toBeHidden();
    await expect(page.locator('#maintainer-resources-empty')).toBeVisible();
  });

  test('when they unlink GitHub in the editor, then their Resources & Plugins list empties', async ({ page }) => {
    const state = account();
    await openOwnProfile(
      page,
      state,
      {
        'DELETE /api/github-link': () => {
          state.me = signedInAs({ as: 'maintainer' });
          return { json: { ok: true } };
        },
      },
      '?view=edit',
    );
    await expect(page.locator('#maintainer-resources-list .maintainer-resource-row')).toHaveCount(1);

    await page.getByRole('button', { name: 'Unlink GitHub' }).click();

    await expect(page.locator('#mpv-github-pill')).toBeHidden();
    await expect(page.locator('#maintainer-resources-list .maintainer-resource-row')).toHaveCount(0);
    await expect(page.locator('#maintainer-resources-list')).toBeHidden();
  });

  test('when they have no reviews, then My Reviews shows its empty state', async ({ page }) => {
    await openOwnProfile(page, account({ reviews: [] }));
    await nav(page, 'My Reviews').click();

    await expect(page.locator('#my-reviews-empty')).toBeVisible();
    await expect(page.locator('#my-reviews-list')).toBeHidden();
  });

  test('when a stack has one item and no version or description, then its row says so', async ({ page }) => {
    await openOwnProfile(
      page,
      account({ stacks: [stack({ items: [{ subjectUrl: UNLISTED_URL }], targetUeVersion: null, description: null })] }),
      {},
      '?view=stacks',
    );

    const row = page.locator('#my-stacks-list .stack-list-row');
    await expect(row.locator('.collection-badge')).toHaveText(['Public']);
    await expect(row.locator('.collection-date')).toHaveText(/^1 item · Updated /);
    await expect(row.locator('.collection-body')).toHaveCount(0);
    await expect(row.locator('.stack-row-slot img')).toHaveCount(0);
    await expect(row.getByRole('link', { name: 'View Cards' })).toHaveAttribute('href', `/stacks/?stack=${encodeURIComponent(stack().atUri)}`);
  });

  test('when the stack name is only spaces, then nothing is posted and a name is asked for', async ({ page }) => {
    const stubbed = await openOwnProfile(page, account(), {}, '?view=stacks');

    await page.locator('#my-stack-name-input').fill('   ');
    await page.getByRole('button', { name: 'Create Stack' }).click();

    await expect(page.locator('#my-stack-form-status')).toHaveText('Stack name is required.');
    expect(sentTo(stubbed, 'POST', '/api/stacks')).toHaveLength(0);
  });

  test('when they create two stacks in a row, then each submit posts once', async ({ page }) => {
    const state = account({ stacks: [] });
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'POST /api/stacks': ({ body }) => {
          const { name } = body as { name: string };
          const created = stack({ atUri: `at://x/${name}`, name, items: [] });
          state.stacks = [...state.stacks, created];
          return { status: 201, json: { ok: true, atUri: created.atUri, stack: created } };
        },
      },
      '?view=stacks',
    );

    await page.locator('#my-stack-name-input').fill('One');
    await page.getByRole('button', { name: 'Create Stack' }).click();
    await expect(page.locator('#my-stacks-list .stack-row-title-link')).toHaveText(['One']);
    await page.locator('#my-stack-name-input').fill('Two');
    await page.getByRole('button', { name: 'Create Stack' }).click();
    await expect(page.locator('#my-stacks-list .stack-row-title-link')).toHaveText(['One', 'Two']);

    expect(sentTo(stubbed, 'POST', '/api/stacks').map((r) => (r.body as { name: string }).name)).toEqual(['One', 'Two']);
  });

  test('when changing visibility or deleting a stack fails, then the row stays and its buttons work again', async ({ page }) => {
    await openOwnProfile(
      page,
      account(),
      {
        'PATCH /api/stacks': () => ({ status: 500, json: { error: 'internal' } }),
        'DELETE /api/stacks': () => ({ status: 500, json: { error: 'internal' } }),
      },
      '?view=stacks',
    );
    const row = page.locator('#my-stacks-list .stack-list-row').nth(0);

    await row.getByRole('button', { name: 'Make Private' }).click();
    await expect(row.getByRole('button', { name: 'Make Private' })).toBeEnabled();

    await row.getByRole('button', { name: 'Delete' }).click();
    await expect(row.getByRole('button', { name: 'Delete' })).toBeEnabled();
    await expect(page.locator('#my-stacks-list .stack-list-row')).toHaveCount(2);
  });

  test('when removing a bookmark fails, then it stays and Remove can be pressed again', async ({ page }) => {
    await openOwnProfile(page, account(), { 'DELETE /api/watch': () => ({ status: 500, json: { error: 'internal' } }) }, '?view=bookmarks');

    const card = page.locator('#profile-bookmarks-list .collection-card');
    await card.getByRole('button', { name: 'Remove' }).click();

    await expect(card.getByRole('button', { name: 'Remove' })).toBeEnabled();
    await expect(page.locator('#profile-bookmarks-list .collection-card')).toHaveCount(1);
  });

  test('when they unwatch a resource in Watchlist, then the watch is deleted and the empty state shows', async ({ page }) => {
    const state = account();
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'DELETE /api/watch': ({ query }) => {
          state.watches = state.watches.filter((w) => w.subjectUrl !== query.get('subjectUrl'));
          return { json: { ok: true } };
        },
      },
      '?view=watchlist',
    );

    const card = page.locator('#profile-watches-list .collection-card');
    await expect(card.locator('.collection-date')).toHaveText(/^Watched /);
    await card.getByRole('button', { name: 'Unwatch' }).click();

    await expect(page.locator('#profile-watches-empty')).toBeVisible();
    await expect(page.locator('#profile-watches-list')).toBeHidden();
    expect(sentTo(stubbed, 'DELETE', '/api/watch').map((r) => r.query.get('subjectUrl'))).toEqual([ORBIT.subjectUrl]);
  });

  test('when notifications are reviews or updates without their own link, then they are labelled and link to the listing', async ({ page }) => {
    const notifications: WatchNotificationItem[] = [
      { ...NOTIFICATION, id: 'review:1', kind: 'review', title: 'New review', detail: undefined, url: undefined },
      { ...NOTIFICATION, id: 'update:1', kind: 'update', title: 'Repo updated', url: undefined, resourceId: undefined },
    ];
    await openOwnProfile(page, account({ notifications }), {}, '?view=watchlist');

    const notes = page.locator('#profile-watch-notifications-list .collection-card');
    await expect(notes.locator('.badge')).toHaveText(['Review', 'Update']);
    await expect(notes.nth(0).locator('.collection-title')).toHaveAttribute('href', `/resources/${ORBIT.id}/`);
    await expect(notes.nth(0).locator('.collection-title')).not.toHaveAttribute('target', /.*/);
    await expect(notes.nth(0).locator('.collection-desc')).toHaveCount(0);
    await expect(notes.nth(1).locator('.collection-title')).toHaveAttribute('href', ORBIT.subjectUrl);
    await expect(notes.nth(1).locator('.collection-title')).toHaveAttribute('target', '_blank');
  });

  test('when there are no notifications or watches, then both empty states show', async ({ page }) => {
    await openOwnProfile(page, account({ notifications: [], watches: [] }), {}, '?view=watchlist');

    await expect(page.locator('#profile-watch-notifications-empty')).toBeVisible();
    await expect(page.locator('#profile-watches-empty')).toBeVisible();
  });

  test('when an editor has webhooks for all watches and for a missing feed, then each says where it is routed', async ({ page }) => {
    await openOwnProfile(
      page,
      account({
        me: EDITOR,
        feeds: [FEED],
        webhooks: [webhookItem(), webhookItem({ id: 'wh-2', feedAtUri: 'at://gone/feed' }), webhookItem({ id: 'wh-3', feedAtUri: FEED.atUri })],
      }),
      {},
      '?view=watchlist',
    );

    await expect(page.locator('#profile-webhooks-list .collection-badge')).toHaveText([
      'All Watched Resources',
      'Feed: at://gone/feed',
      'Feed: Networking',
    ]);
    await expect(page.locator('#profile-feeds-list .collection-card-meta')).toHaveCount(0);
    await expect(page.locator('#webhook-feed-select option')).toHaveText(['All Watched Resources', 'Networking']);
  });

  test('when an editor deletes a feed and a webhook, then each is sent and leaves its list', async ({ page }) => {
    const state = account({ me: EDITOR, feeds: [FEED], webhooks: [webhookItem()] });
    const stubbed = await openOwnProfile(
      page,
      state,
      {
        'DELETE /api/feeds': () => {
          state.feeds = [];
          return { json: { ok: true } };
        },
        'DELETE /api/webhooks/discord': () => {
          state.webhooks = [];
          return { json: { ok: true } };
        },
      },
      '?view=watchlist',
    );

    await page.locator('#profile-feeds-list').getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('#profile-feeds-empty')).toBeVisible();
    await expect(page.locator('#webhook-feed-select option')).toHaveText(['All Watched Resources']);

    await page.locator('#profile-webhooks-list').getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('#profile-webhooks-empty')).toBeVisible();

    expect(sentTo(stubbed, 'DELETE', '/api/feeds').map((r) => r.query.get('atUri'))).toEqual([FEED.atUri]);
    expect(sentTo(stubbed, 'DELETE', '/api/webhooks/discord').map((r) => r.query.get('id'))).toEqual(['wh-1']);
  });

  test('when deleting a feed or webhook fails, then it stays and Delete can be pressed again', async ({ page }) => {
    await openOwnProfile(
      page,
      account({ me: EDITOR, feeds: [FEED], webhooks: [webhookItem()] }),
      {
        'DELETE /api/feeds': () => ({ status: 500, json: { error: 'internal' } }),
        'DELETE /api/webhooks/discord': () => ({ status: 500, json: { error: 'internal' } }),
      },
      '?view=watchlist',
    );

    await page.locator('#profile-feeds-list').getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('#profile-feeds-list').getByRole('button', { name: 'Delete' })).toBeEnabled();
    await page.locator('#profile-webhooks-list').getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('#profile-webhooks-list').getByRole('button', { name: 'Delete' })).toBeEnabled();
    await expect(page.locator('#profile-feeds-list .collection-card')).toHaveCount(1);
    await expect(page.locator('#profile-webhooks-list .collection-card')).toHaveCount(1);
  });

  test('when an editor submits a feed name of only spaces or a refused feed or webhook, then the reason is shown', async ({ page }) => {
    const stubbed = await openOwnProfile(
      page,
      account({ me: EDITOR }),
      {
        'POST /api/feeds': () => ({ status: 403, json: { error: 'forbidden', message: 'Editors only.' } }),
        'POST /api/webhooks/discord': () => ({ status: 400, json: { error: 'invalid_webhook', message: 'Not a Discord webhook.' } }),
      },
      '?view=watchlist',
    );

    await page.locator('#feed-name-input').fill('   ');
    await page.getByRole('button', { name: 'Save Feed' }).click();
    await expect(page.locator('#feed-form-status')).toHaveText('Feed name is required.');
    expect(sentTo(stubbed, 'POST', '/api/feeds')).toHaveLength(0);

    await page.locator('#feed-name-input').fill('Networking');
    await page.getByRole('button', { name: 'Save Feed' }).click();
    await expect(page.locator('#feed-form-status')).toHaveText('Editors only.');
    await expect(page.getByRole('button', { name: 'Save Feed' })).toBeEnabled();

    await page.locator('#webhook-url-input').fill('https://discord.com/api/webhooks/1/x');
    await page.getByRole('button', { name: 'Add Webhook' }).click();
    await expect(page.locator('#webhook-form-status')).toHaveText('Not a Discord webhook.');
    await expect(page.getByRole('button', { name: 'Add Webhook' })).toBeEnabled();
    expect(sentTo(stubbed, 'POST', '/api/webhooks/discord').map((r) => r.body)).toEqual([
      { webhookUrl: 'https://discord.com/api/webhooks/1/x', feedAtUri: null },
    ]);
  });

  test('when activity items carry details, then the detail is shown under the item', async ({ page }) => {
    const activity: ActivityResponse = {
      ...ACTIVITY,
      currentStreak: 0,
      longestStreak: 1,
      feed: [
        { id: 'sub:1', kind: 'submission', title: 'Submitted a plugin', detail: 'Pending review', createdAt: '2026-12-18T12:00:00.000Z' },
        { id: 'review:2', kind: 'review', title: 'Reviewed a resource', subjectUrl: UNLISTED_URL, createdAt: '2026-12-18T12:00:00.000Z' },
      ],
    };
    await openProfile(page, accountApi(account(), { 'GET /api/activity': () => ({ json: activity }) }), '?view=activity');

    await expect(page.locator('#activity-longest-streak')).toHaveText('1 day');
    await expect(page.locator('#activity-current-streak')).toHaveText('0 days');
    const items = page.locator('#activity-feed-list .collection-card');
    await expect(items.nth(0).locator('.collection-title')).toHaveText('Submitted a plugin');
    await expect(items.nth(0).locator('.collection-desc')).toHaveText('Pending review');
    await expect(items.nth(0).locator('.collection-link')).toHaveCount(0);
    await expect(items.nth(1).locator('.collection-link')).toHaveText('github.com/someone/not-in-catalog');
  });

  test('when there is no activity, then the feed shows its empty state', async ({ page }) => {
    const empty: ActivityResponse = { ...ACTIVITY, days: [], currentStreak: 0, longestStreak: 0, feed: [] };
    await openProfile(page, accountApi(account(), { 'GET /api/activity': () => ({ json: empty }) }), '?view=activity');

    await expect(page.locator('#activity-feed-empty')).toBeVisible();
    await expect(page.locator('#activity-longest-streak')).toHaveText('0 days');
    await expect(page.locator('#activity-feed-list')).toBeHidden();
    await expect(page.locator('#activity-streak-grid .streak-cell[data-level="0"]')).toHaveCount(364);
  });

  test('then the activity legend runs through five shades of green from the empty colour', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=activity');

    const shades = await page
      .locator('.streak-legend .streak-cell')
      .evaluateAll((cells) => cells.map((cell) => getComputedStyle(cell).backgroundColor));
    expect(shades).toEqual(['rgb(15, 17, 23)', 'rgb(14, 68, 41)', 'rgb(0, 109, 50)', 'rgb(38, 166, 65)', 'rgb(57, 211, 83)']);
  });

  test('then each day in the activity grid is drawn like the legend cell for its level', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=activity');
    await expect(page.locator('#activity-streak-grid .streak-cell')).toHaveCount(364);

    const looks = (selector: string) =>
      page.locator(selector).evaluateAll((cells) =>
        cells.map((cell) => {
          const style = getComputedStyle(cell);
          return { level: cell.getAttribute('data-level'), width: style.width, height: style.height, background: style.backgroundColor };
        }),
      );
    const legend = await looks('.streak-legend .streak-cell');
    const grid = await looks('#activity-streak-grid .streak-cell');

    expect(grid.some((cell) => cell.level !== '0')).toBe(true);
    for (const cell of grid) {
      expect(cell).toEqual(legend.find((shade) => shade.level === cell.level));
    }
  });

  test('when they copy a new API key, then the button says whether the copy worked', async ({ page }) => {
    await page.addInitScript(() => {
      const copied: string[] = [];
      Object.assign(window, { copied });
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            if ((window as { failCopy?: boolean }).failCopy) throw new Error('denied');
            copied.push(text);
          },
        },
      });
    });
    await openOwnProfile(
      page,
      account(),
      { 'POST /api/keys': () => ({ status: 201, json: { ok: true, key: apiKey({ id: 'key-2' }), secret: 'au_copy_me' } }) },
      '?view=settings',
    );

    await page.locator('#api-key-label-input').fill('CI bot');
    await page.getByRole('button', { name: 'Generate API Key' }).click();
    await page.locator('#api-key-copy-btn').click();
    await expect(page.locator('#api-key-copy-btn')).toHaveText('Copied');
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual(['au_copy_me']);

    await page.locator('#api-keys-list').getByRole('button', { name: 'Reissue' }).click();
    await expect(page.locator('#api-key-copy-btn')).toHaveText('Copy');
    await page.evaluate(() => Object.assign(window, { failCopy: true }));
    await page.locator('#api-key-copy-btn').click();
    await expect(page.locator('#api-key-copy-btn')).toHaveText('Copy failed');
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual(['au_copy_me']);
  });

  test('when they generate two keys in a row, then each submit posts once', async ({ page }) => {
    const stubbed = await openOwnProfile(
      page,
      account(),
      { 'POST /api/keys': ({ body }) => ({ status: 201, json: { ok: true, key: apiKey(), secret: `s_${(body as { label: string }).label}` } }) },
      '?view=settings',
    );

    await page.locator('#api-key-label-input').fill('one');
    await page.getByRole('button', { name: 'Generate API Key' }).click();
    await expect(page.locator('#api-key-secret-value')).toHaveText('s_one');
    await page.locator('#api-key-label-input').fill('two');
    await page.getByRole('button', { name: 'Generate API Key' }).click();
    await expect(page.locator('#api-key-secret-value')).toHaveText('s_two');

    expect(sentTo(stubbed, 'POST', '/api/keys').map((r) => r.body)).toEqual([{ label: 'one' }, { label: 'two' }]);
  });

  test('when a key has been used or reissuing and revoking fail, then the card says when and its buttons work again', async ({ page }) => {
    await openOwnProfile(
      page,
      account({ keys: [apiKey({ lastUsedAt: '2026-12-12T12:00:00.000Z' })] }),
      {
        'POST /api/keys': () => ({ status: 500, json: { error: 'internal' } }),
        'DELETE /api/keys': () => ({ status: 500, json: { error: 'internal' } }),
      },
      '?view=settings',
    );

    const card = page.locator('#api-keys-list .collection-card');
    await expect(card.locator('.collection-date')).toHaveText(/^Created .+ · Last used .+$/);
    await card.getByRole('button', { name: 'Reissue' }).click();
    await expect(card.getByRole('button', { name: 'Reissue' })).toBeEnabled();
    await card.getByRole('button', { name: 'Revoke' }).click();
    await expect(card.getByRole('button', { name: 'Revoke' })).toBeEnabled();
    await expect(page.locator('#api-key-secret-banner')).toBeHidden();
  });

  test('when they press Log Out, then the button is disabled while the session ends', async ({ page }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${site.origin}/oauth/logout`, async (route) => {
      await held;
      await route.fulfill({ json: { ok: true } });
    });
    await openOwnProfile(page, account());

    await page.locator('#account-logout-btn').click();
    await expect(page.locator('#account-logout-btn')).toBeDisabled();
    release();
    await page.waitForURL(`${site.origin}${base}`);
  });

  test('when they open their own profile by DID, then their stacks, bookmarks, watchlist and keys are filled in', async ({ page }) => {
    await openProfile(page, accountApi(account()), `?did=${encodeURIComponent(MEMBER_DID)}`);

    await expect(page.locator('#activity-longest-streak')).toHaveText('4 days');
    await expect(page.locator('#my-stacks-list .stack-list-row')).toHaveCount(2);
    await expect(page.locator('#profile-bookmarks-list .collection-card')).toHaveCount(1);
    await expect(page.locator('#profile-watches-list .collection-card')).toHaveCount(1);
    await expect(page.locator('#api-keys-list .collection-card')).toHaveCount(1);
    await expect(page.locator('#maintainer-resources-list .maintainer-resource-row')).toHaveText([ORBIT.name]);
    await expect(page.locator('#settings-handle')).toHaveText('@dev.example.com');
    await expect(page.locator('#mpv-stat-submitted')).toHaveText('3');
  });

  test("then the served page carries no one member's account details", async ({ page }) => {
    const html = await (await page.request.get(`${site.origin}${base}profile/`)).text();

    expect(html).not.toContain('FragMagnet');
    expect(html).not.toContain('Scott Kirvan');
    expect(html).not.toContain('did:plc:');

    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/`);
    await expect(page.locator('#profile-unauthenticated')).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(/FragMagnet|Scott Kirvan|scottkirvan\.com/);
  });

  test('when their own or another member\'s profile loads, then Bluesky is never asked for a profile', async ({ page }) => {
    const hosts = new Set<string>();
    page.on('request', (request) => hosts.add(new URL(request.url()).hostname));

    await openOwnProfile(page, account());
    await page.goto(`${site.origin}${base}profile/?did=${encodeURIComponent('did:plc:other1')}`);
    await expect(page.locator('#profile-authenticated')).toBeVisible();
    await page.waitForLoadState('networkidle');

    expect([...hosts].filter((host) => /bsky/i.test(host))).toEqual([]);
  });

  test('when they open the account menu, then Hidden links to the hidden-items page', async ({ page }) => {
    await openOwnProfile(page, account());

    await expect(page.locator('#profile-account-nav').getByRole('link', { name: 'Hidden', exact: true })).toHaveAttribute('href', '/hidden/');
  });

  test('when they open Resources & Plugins, then it is headed Your entries with no per-entry edit buttons', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=resources');

    await expect(view(page, 'resources').getByRole('heading', { name: 'Your entries' })).toBeVisible();
    await expect(view(page, 'resources')).not.toContainText('Manage your maintained catalog listings');
    await expect(view(page, 'resources').getByRole('button')).toHaveCount(0);
  });

  test('when they open My Stacks, then the New Stack form asks for no item URLs', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=stacks');

    await expect(page.locator('#my-stacks-form').getByRole('textbox')).toHaveCount(3);
    await expect(page.locator('#my-stacks-form').getByPlaceholder(/url/i)).toHaveCount(0);
  });

  test('when they open Edit Profile, then the editor is inline, not a dialog, and asks for no licences', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=edit');

    await expect(view(page, 'edit').locator('form')).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(view(page, 'edit')).not.toContainText(/licen[cs]e/i);
  });

  test('when an editor opens Watchlist, then the staff sections are marked (admin)', async ({ page }) => {
    await openOwnProfile(page, account({ me: EDITOR }), {}, '?view=watchlist');

    await expect(view(page, 'watchlist').getByRole('heading', { name: 'Saved Feeds (admin)' })).toBeVisible();
    await expect(view(page, 'watchlist').getByRole('heading', { name: 'Discord Webhooks (admin)' })).toBeVisible();
  });
});

test.describe('given a signed-in member on a phone, where the activity grid is wider than its card', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const scrolledToNewest = (page: Page) =>
    page.locator('#activity-streak-grid').evaluate((grid) => ({
      overflows: grid.scrollWidth > grid.clientWidth,
      atEnd: grid.scrollLeft + grid.clientWidth >= grid.scrollWidth - 1,
    }));

  test('when they open Activity directly, then the grid starts scrolled to the most recent days', async ({ page }) => {
    await openOwnProfile(page, account(), {}, '?view=activity');
    await expect(page.locator('#activity-streak-grid .streak-cell')).toHaveCount(364);

    await expect.poll(() => scrolledToNewest(page)).toEqual({ overflows: true, atEnd: true });
  });

  test('when they switch to Activity from another view, then the grid starts scrolled to the most recent days', async ({ page }) => {
    await openOwnProfile(page, account());
    await expect(page.locator('#activity-streak-grid .streak-cell')).toHaveCount(364);

    await nav(page, 'Activity').click();

    await expect(view(page, 'activity')).toBeVisible();
    await expect.poll(() => scrolledToNewest(page)).toEqual({ overflows: true, atEnd: true });
  });
});
