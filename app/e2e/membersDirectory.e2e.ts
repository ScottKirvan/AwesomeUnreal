import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MeResponse } from '../src/lib/authLoginUi.js';
import type { CommunityMemberEntry } from '../src/lib/membersDirectory.js';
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

type MeBody =
  | { authenticated: true; user: Omit<MeResponse, 'authenticated'> }
  | { authenticated: false; user: null };

interface MembersBody {
  ok: true;
  members: CommunityMemberEntry[];
}

const signedIn = (roles: string[], opsScopes: string[] = []): MeBody => ({
  authenticated: true,
  user: {
    did: 'did:plc:viewer',
    handle: 'viewer.example.com',
    pdsUrl: 'https://pds.example.com',
    githubLink: null,
    roles,
    opsScopes,
  },
});

const member = (overrides: Partial<CommunityMemberEntry> & Pick<CommunityMemberEntry, 'did'>): CommunityMemberEntry => ({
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
  submittedCount: 0,
  updatedAt: '2026-12-20T12:00:00.000Z',
  ...overrides,
});

const TOOLS_CLAIMED = member({
  did: 'did:plc:toolsmith',
  handle: 'toolsmith.bsky.social',
  displayName: 'Tool Smith',
  bio: 'Builds linters for a living',
  avatarUrl: 'https://cdn.example.com/toolsmith.png',
  githubLogin: 'fixture-tools',
  isMaintainer: true,
});

const NEW_MEMBER = member({
  did: 'did:plc:newbee',
  handle: 'newbee.bsky.social',
  displayName: 'New Bee',
  avatarUrl: 'https://cdn.example.com/newbee.png',
  ueVersions: ['5.4', '5.5'],
});

const UNRESOLVED = member({ did: 'did:plc:anon' });

async function stubApi(page: Page, options: { me?: MeBody; members?: MembersBody } = {}) {
  const asked: string[] = [];
  await page.route(
    (url) => url.origin === site.origin && (url.pathname === '/api/me' || url.pathname === '/api/members'),
    async (route: Route) => {
      const { pathname } = new URL(route.request().url());
      asked.push(pathname);
      if (pathname === '/api/me') {
        await route.fulfill({ json: options.me ?? { authenticated: false, user: null } });
        return;
      }
      await route.fulfill({ json: options.members ?? { ok: true, members: [] } });
    },
  );
  await page.route('https://public.api.bsky.app/**', (route) =>
    route.fulfill({
      json: {
        did: 'did:plc:anon',
        handle: 'anon.bsky.social',
        displayName: 'Anon Resolved',
        description: 'Found on Bluesky',
        avatar: 'https://cdn.bsky.app/img/avatar/anon.jpg',
      },
    }),
  );
  return asked;
}

const membersUrl = () => `${site.origin}${base}members/`;
const shownNames = (page: Page) => page.locator('#members-grid .member-card:not([hidden]) .member-card-name');
const card = (page: Page, name: string) =>
  page.locator('#members-grid .member-card').filter({ has: page.locator('.member-card-name', { hasText: name }) });

const BY_RANK = ['FixtureContributor', 'fixture-cams', 'fixture-fx', 'fixture-tools', 'RemRemRemRe', 'example-org'];

test.describe('given a visitor who is not signed in', () => {
  test('when they open /members/, then the directory stays hidden behind a Bluesky sign-in prompt', async ({ page }) => {
    await stubApi(page);
    await page.goto(membersUrl());

    await expect(page.locator('#members-gate-msg')).toHaveText('Sign in with Bluesky to view the Members Directory.');
    await expect(page.getByRole('button', { name: 'Sign in with Bluesky' })).toBeVisible();
    await expect(page.locator('#members-workspace')).toBeHidden();
  });

  test('when no Worker answers /api/me, then the page treats them as signed out', async ({ page }) => {
    await page.goto(membersUrl());

    await expect(page.locator('#members-gate-msg')).toHaveText('Sign in with Bluesky to view the Members Directory.');
    await expect(page.locator('#members-workspace')).toBeHidden();
  });

  test('when they press Sign in with Bluesky, then the login dialog opens with the handle field focused', async ({ page }) => {
    await stubApi(page);
    await page.goto(membersUrl());
    await page.getByRole('button', { name: 'Sign in with Bluesky' }).click();

    await expect(page.locator('#login-dialog')).toBeVisible();
    await expect(page.locator('#login-handle-input')).toBeFocused();
  });

  test('then the page never asks for the community members list', async ({ page }) => {
    const asked = await stubApi(page, { members: { ok: true, members: [TOOLS_CLAIMED] } });
    await page.goto(membersUrl());
    await expect(page.locator('#members-gate-msg')).toHaveText('Sign in with Bluesky to view the Members Directory.');

    expect(asked).not.toContain('/api/members');
  });
});

test.describe('given a signed-in member without staff permissions', () => {
  test('when they open /members/, then they are told it needs Moderator, Editor or Admin and see no directory', async ({ page }) => {
    await stubApi(page, { me: signedIn(['maintainer']) });
    await page.goto(membersUrl());

    await expect(page.locator('#members-gate-msg')).toHaveText('This page requires Moderator, Editor, or Admin permissions.');
    await expect(page.getByRole('button', { name: 'Sign in with Bluesky' })).toBeHidden();
    await expect(page.locator('#members-workspace')).toBeHidden();
  });
});

for (const [label, me] of [
  ['an editor', signedIn(['editor'])],
  ['a moderator', signedIn(['mod'])],
  ['an admin', signedIn(['admin'])],
  ['an ops member with the petitions scope', signedIn(['ops'], ['petitions'])],
] as const) {
  test(`given ${label}, when they open /members/, then the directory replaces the permissions check`, async ({ page }) => {
    await stubApi(page, { me });
    await page.goto(membersUrl());

    await expect(page.locator('#members-workspace')).toBeVisible();
    await expect(page.locator('#members-gate')).toBeHidden();
  });
}

test.describe('given an editor and no community members from the Worker', () => {
  test.beforeEach(async ({ page }) => {
    await stubApi(page, { me: signedIn(['editor']) });
    await page.goto(membersUrl());
    await expect(page.locator('#members-workspace')).toBeVisible();
  });

  test('then every catalog owner and contributor is listed by DEVmeter rank, with a count', async ({ page }) => {
    await expect(shownNames(page)).toHaveText(BY_RANK);
    await expect(page.locator('#member-count')).toHaveText('6 members');
    await expect(page.locator('#members-empty')).toBeHidden();
  });

  test('then the four top-ranked members are featured', async ({ page }) => {
    await expect(page.locator('.featured-member-card .featured-name')).toHaveText(BY_RANK.slice(0, 4));
    const featured = page.locator('.featured-member-card').filter({ hasText: 'fixture-fx' });
    await expect(featured.locator('.role-badge')).toHaveText('Maintainer');
    await expect(featured.locator('.featured-stats')).toContainText('1 plugin');
    await expect(featured.locator('.featured-stats')).toContainText('★ 60');
  });

  test('then a maintainer card shows its role, plugin, stars and sponsorship, linking to the member page', async ({ page }) => {
    const cams = card(page, 'fixture-cams');
    await expect(cams.locator('.role-badge')).toHaveText('Maintainer');
    await expect(cams.locator('.member-card-handle')).toHaveText('@fixture-cams');
    await expect(cams.locator('.member-plugin-pill')).toHaveText(['OrbitCameraKit']);
    await expect(cams.locator('.member-plugin-pill')).toHaveAttribute('href', `${base}resources/fixture-cams-orbitcamerakit-d3a17a/`);
    await expect(cams.locator('.member-card-foot')).toContainText('1 plugin');
    await expect(cams.locator('.member-card-foot')).toContainText('★ 40');
    await expect(cams.locator('.sponsor-tag')).toHaveText('Sponsorable');
    await expect(cams.locator('a.member-card-head')).toHaveAttribute('href', `${base}members/fixture-cams/`);
  });

  test('then a contributor who owns nothing is a Contributor with their contributions counted', async ({ page }) => {
    const contributor = card(page, 'FixtureContributor');
    await expect(contributor.locator('.role-badge')).toHaveText('Contributor');
    await expect(contributor.locator('.member-plugin-pill')).toHaveText(['RemAbilityUtility', 'OrbitCameraKit']);
    await expect(contributor.locator('.member-card-foot')).toContainText('2 contribs');
    await expect(contributor.locator('.member-card-foot')).toContainText('★ 0');
    await expect(contributor.locator('.sponsor-tag')).toHaveCount(0);
  });

  test('when they type a name, then only matching members show and the count follows', async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Filter members' }).fill('REMREM');

    await expect(shownNames(page)).toHaveText(['RemRemRemRe']);
    await expect(page.locator('#member-count')).toHaveText('1 member');
  });

  test('when they type a resource name, then its owner and its contributors show', async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Filter members' }).fill('orbitcamera');

    await expect(shownNames(page)).toHaveText(['FixtureContributor', 'fixture-cams']);
    await expect(page.locator('#member-count')).toHaveText('2 members');
  });

  test('when nothing matches, then the empty message shows and the count is zero; clearing restores everyone', async ({ page }) => {
    const search = page.getByRole('searchbox', { name: 'Filter members' });
    await search.fill('no-such-member');

    await expect(shownNames(page)).toHaveCount(0);
    await expect(page.locator('#members-empty')).toHaveText('No matching members or maintainers found.');
    await expect(page.locator('#member-count')).toHaveText('0 members');

    await search.fill('');
    await expect(shownNames(page)).toHaveText(BY_RANK);
    await expect(page.locator('#members-empty')).toBeHidden();
  });

  for (const [filter, shown] of [
    ['Contributors', ['FixtureContributor']],
    ['Multi-Repo', ['FixtureContributor']],
    ['Sponsorable', ['fixture-cams']],
  ] as const) {
    test(`when they pick the ${filter} filter, then only those members show and the pill is active`, async ({ page }) => {
      await page.getByRole('button', { name: filter, exact: true }).click();

      await expect(shownNames(page)).toHaveText([...shown]);
      await expect(page.locator('#member-count')).toHaveText(`${shown.length} member${shown.length === 1 ? '' : 's'}`);
      await expect(page.getByRole('button', { name: filter, exact: true })).toHaveClass(/is-active/);
      await expect(page.getByRole('button', { name: 'All', exact: true })).not.toHaveClass(/is-active/);
    });
  }

  test('when they pick Claimed with no claimed members, then the empty message shows; All brings everyone back', async ({ page }) => {
    await page.getByRole('button', { name: 'Claimed', exact: true }).click();
    await expect(shownNames(page)).toHaveCount(0);
    await expect(page.locator('#members-empty')).toBeVisible();

    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(shownNames(page)).toHaveText(BY_RANK);
  });

  test('when a filter and a search are both set, then a member must match both', async ({ page }) => {
    await page.getByRole('button', { name: 'Sponsorable', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Filter members' }).fill('fixture-fx');

    await expect(shownNames(page)).toHaveCount(0);
    await expect(page.locator('#members-empty')).toBeVisible();
  });

  for (const [option, order] of [
    ['Most Stars', ['fixture-fx', 'fixture-cams', 'fixture-tools', 'RemRemRemRe', 'example-org', 'FixtureContributor']],
    ['Most Maintained', ['fixture-fx', 'fixture-cams', 'fixture-tools', 'RemRemRemRe', 'example-org', 'FixtureContributor']],
    ['Name (A–Z)', ['example-org', 'fixture-cams', 'fixture-fx', 'fixture-tools', 'FixtureContributor', 'RemRemRemRe']],
  ] as const) {
    test(`when they sort by ${option}, then the cards reorder`, async ({ page }) => {
      await page.getByRole('combobox', { name: 'Sort members' }).selectOption({ label: option });

      await expect(shownNames(page)).toHaveText([...order]);
    });
  }

  test('when they sort away and back to DEVmeter, then the rank order returns', async ({ page }) => {
    const sort = page.getByRole('combobox', { name: 'Sort members' });
    await sort.selectOption({ label: 'Name (A–Z)' });
    await sort.selectOption({ label: 'DEVmeter (Popular)' });

    await expect(shownNames(page)).toHaveText(BY_RANK);
  });

  test('when a filter is set and they sort, then the filter still applies', async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Filter members' }).fill('fixture-');
    await page.getByRole('combobox', { name: 'Sort members' }).selectOption({ label: 'Most Stars' });

    await expect(shownNames(page)).toHaveText(['fixture-fx', 'fixture-cams', 'fixture-tools']);
  });
});

test.describe('given an editor and community members from the Worker', () => {
  test.beforeEach(async ({ page }) => {
    await stubApi(page, {
      me: signedIn(['editor']),
      members: { ok: true, members: [TOOLS_CLAIMED, NEW_MEMBER, UNRESOLVED] },
    });
    await page.goto(membersUrl());
    await expect(page.locator('#members-workspace')).toBeVisible();
    await expect(page.locator('#member-count')).toHaveText('8 members');
  });

  test('then a member whose GitHub login owns a listing takes over that card as a claimed Maintainer', async ({ page }) => {
    const claimed = card(page, 'Tool Smith');
    await expect(claimed.locator('.role-badge')).toHaveText('Maintainer');
    await expect(claimed.locator('.role-badge')).toHaveClass(/role-claimed/);
    await expect(claimed.locator('.member-card-bio')).toHaveText('Builds linters for a living');
    await expect(claimed.locator('.member-avatar')).toHaveAttribute('src', TOOLS_CLAIMED.avatarUrl!);
    await expect(claimed.locator('.member-plugin-pill')).toHaveText(['BlueprintLinter']);
    await expect(claimed.locator('a.member-card-head')).toHaveAttribute('href', `${base}members/fixture-tools/`);
    await expect(card(page, 'fixture-tools')).toHaveCount(0);
  });

  test('then a member with no listing gets a new Member card linking to their profile', async ({ page }) => {
    const added = card(page, 'New Bee');
    await expect(added.locator('.role-badge')).toHaveText('Member');
    await expect(added.locator('.member-card-handle')).toHaveText('@newbee.bsky.social');
    await expect(added.locator('.member-card-foot')).toHaveText('UE 5.4, 5.5');
    await expect(added.locator('a.member-card-head')).toHaveAttribute('href', `${base}profile/?did=did%3Aplc%3Anewbee`);
  });

  test('then a member missing a name, handle and avatar is filled in from their public Bluesky profile', async ({ page }) => {
    const resolved = card(page, 'Anon Resolved');
    await expect(resolved.locator('.member-card-handle')).toHaveText('@anon.bsky.social');
    await expect(resolved.locator('.member-card-bio')).toHaveText('Found on Bluesky');
    await expect(resolved.locator('.member-avatar')).toHaveAttribute('src', 'https://cdn.bsky.app/img/avatar/anon.jpg');
    await expect(resolved.locator('.member-card-foot')).toHaveText('Community Member');
  });

  test('then claimed members lead the DEVmeter order', async ({ page }) => {
    await expect(shownNames(page)).toHaveText([
      'Tool Smith',
      'New Bee',
      'Anon Resolved',
      'FixtureContributor',
      'fixture-cams',
      'fixture-fx',
      'RemRemRemRe',
      'example-org',
    ]);
  });

  test('then claimed members are featured first, ahead of the top unclaimed maintainers', async ({ page }) => {
    await expect(page.locator('.featured-member-card .featured-name')).toHaveText([
      'Tool Smith',
      'New Bee',
      'Anon Resolved',
      'FixtureContributor',
    ]);
    const smith = page.locator('.featured-member-card').filter({ hasText: 'Tool Smith' });
    await expect(smith.locator('.featured-card-foot')).toHaveText('1 plugin★ 25');
    const bee = page.locator('.featured-member-card').filter({ hasText: 'New Bee' });
    await expect(bee.locator('.featured-card-foot')).toHaveText('Community MemberUE 5.4, 5.5');
  });

  test('when they pick Claimed, then only the signed-in community members show', async ({ page }) => {
    await page.getByRole('button', { name: 'Claimed', exact: true }).click();

    await expect(shownNames(page)).toHaveText(['Tool Smith', 'New Bee', 'Anon Resolved']);
    await expect(page.locator('#member-count')).toHaveText('3 members');
  });

  test('when they search by a live handle or bio, then the claimed card is found', async ({ page }) => {
    const search = page.getByRole('searchbox', { name: 'Filter members' });
    await search.fill('toolsmith.bsky');
    await expect(shownNames(page)).toHaveText(['Tool Smith']);

    await search.fill('linters for a living');
    await expect(shownNames(page)).toHaveText(['Tool Smith']);

    await search.fill('did:plc:newbee');
    await expect(shownNames(page)).toHaveText(['New Bee']);
  });
});
