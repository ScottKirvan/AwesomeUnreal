import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SavedProfileData } from '../src/lib/profilePage.js';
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

const GITHUB_LINK = { githubUserId: '9001', githubLogin: 'octodev', verifiedAt: '2026-12-01T00:00:00.000Z' };

const SAVED: SavedProfileData = {
  $type: 'org.awesomeunreal.profile',
  profileSource: 'custom',
  displayName: 'Octo Dev',
  bio: 'Gameplay programmer.',
  websiteUrl: 'https://octo.example.com',
  avatarUrl: 'https://cdn.example.com/avatar.webp',
  ueVersions: ['5.5', '5.4'],
  ueVersion: '5.5',
  platforms: ['Win64', 'Linux'],
  techStack: ['C++', 'GAS'],
  links: [{ platform: 'artstation', label: 'Portfolio', url: 'https://artstation.com/octo' }],
  updatedAt: '2026-12-20T10:00:00.000Z',
};

const profileBody = (profile: SavedProfileData | null) => ({
  did: MEMBER_DID,
  profile,
  updatedAt: profile?.updatedAt ?? null,
});

function memberApi(me: MeBody, extra: ApiHandlers = {}): ApiHandlers {
  return {
    'GET /api/me': () => ({ json: me }),
    'GET /api/profile': () => ({ json: profileBody(SAVED) }),
    ...extra,
  };
}

async function openSignedIn(page: Page, handlers: ApiHandlers, query = '') {
  await setSignedInHint(page, site.origin);
  const stubbed = await stubApi(page, site.origin, handlers);
  await page.goto(`${site.origin}${base}profile/edit/${query}`);
  await expect(page.locator('#edit-display-name')).toHaveValue(/./);
  return stubbed;
}

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

const status = (page: Page) => page.locator('#edit-profile-status');

test.describe('given a signed-out visitor on /profile/edit/', () => {
  test('when the page loads, then it asks them to sign in and shows no form', async ({ page }) => {
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/edit/`);

    await expect(page.getByRole('heading', { name: 'Sign in with ATProto to edit your profile' })).toBeVisible();
    await expect(page.locator('#edit-loading')).toBeHidden();
    await expect(page.locator('#edit-authenticated')).toBeHidden();
  });

  test('when they press Sign in with ATProto, then the login dialog opens with the handle field focused', async ({ page }) => {
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/edit/`);

    await page.locator('#edit-signin-btn').click();
    await expect(page.locator('#login-dialog')).toBeVisible();
    await expect(page.locator('#login-handle-input')).toBeFocused();
  });

  test('when the sign-in hint cookie is stale, then the session check wins and the sign-in prompt replaces the form', async ({ page }) => {
    await setSignedInHint(page, site.origin);
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/edit/`);

    await expect(page.locator('#edit-unauthenticated')).toBeVisible();
    await expect(page.locator('#edit-authenticated')).toBeHidden();
  });
});

test.describe('given a signed-in member on /profile/edit/', () => {
  test('when the page loads, then the form holds their saved profile', async ({ page }) => {
    await openSignedIn(page, memberApi(signedInAs({ githubLink: GITHUB_LINK })));

    await expect(page.getByRole('heading', { name: 'Edit Profile' })).toBeVisible();
    await expect(page.locator('#edit-unauthenticated')).toBeHidden();
    await expect(page.locator('#edit-profile-source')).toHaveValue('custom');
    await expect(page.locator('#edit-display-name')).toHaveValue('Octo Dev');
    await expect(page.locator('#edit-bio')).toHaveValue('Gameplay programmer.');
    await expect(page.locator('#edit-website-url')).toHaveValue('https://octo.example.com');
    await expect(page.locator('#edit-avatar-url')).toHaveValue('https://cdn.example.com/avatar.webp');
    await expect(page.locator('#edit-avatar-preview')).toHaveAttribute('src', 'https://cdn.example.com/avatar.webp');
    await expect(page.locator('#edit-avatar-placeholder')).toBeHidden();
    await expect(page.locator('#edit-banner-placeholder')).toBeVisible();

    const checkedUe = page.locator('#edit-ue-versions-group input:checked');
    await expect(checkedUe).toHaveCount(2);
    await expect(page.locator('#edit-ue-versions-group input[value="5.5"]')).toBeChecked();
    await expect(page.locator('#edit-ue-versions-group input[value="5.4"]')).toBeChecked();
    await expect(page.locator('#edit-platforms-group input:checked')).toHaveCount(2);
    await expect(page.locator('#edit-platforms-group input[value="Linux"]')).toBeChecked();

    await expect(page.locator('#edit-tech-stack-chips .tech-stack-chip > span')).toHaveText(['C++', 'GAS']);
    const link = page.locator('#edit-links-list .edit-link-row');
    await expect(link).toHaveCount(1);
    await expect(link.locator('.edit-link-platform')).toHaveValue('artstation');
    await expect(link.locator('.edit-link-label')).toHaveValue('Portfolio');
    await expect(link.locator('.edit-link-url')).toHaveValue('https://artstation.com/octo');

    await expect(page.locator('#github-linked-box')).toBeVisible();
    await expect(page.locator('#github-linked-handle')).toHaveText('@octodev');
    await expect(page.locator('#github-unlinked-box')).toBeHidden();
  });

  test('when they have no GitHub link, then the Link GitHub Account button returns them here afterwards', async ({ page }) => {
    await openSignedIn(page, memberApi(signedInAs()));

    await expect(page.locator('#github-linked-box')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Link GitHub Account' })).toHaveAttribute(
      'href',
      `/oauth/github/login?returnTo=${encodeURIComponent('/profile/edit/')}`,
    );
  });

  test('when they have saved nothing yet, then the form falls back to their account display name', async ({ page }) => {
    await openSignedIn(
      page,
      memberApi(signedInAs({ displayName: 'From Account' }), { 'GET /api/profile': () => ({ json: profileBody(null) }) }),
    );

    await expect(page.locator('#edit-display-name')).toHaveValue('From Account');
    await expect(page.locator('#edit-bio')).toHaveValue('');
    await expect(page.locator('#edit-ue-versions-group input:checked')).toHaveCount(0);
    await expect(page.locator('#edit-links-list .edit-link-row')).toHaveCount(0);
    await expect(page.locator('#edit-tech-stack-chips')).toBeHidden();
  });

  test('when they change fields and save, then the whole profile is PUT and they are sent to /profile/', async ({ page }) => {
    const stubbed = await openSignedIn(
      page,
      memberApi(signedInAs(), {
        'PUT /api/profile': ({ body }) => ({
          json: { ok: true, did: MEMBER_DID, atUri: `at://${MEMBER_DID}/org.awesomeunreal.profile/self`, profile: body },
        }),
      }),
    );

    await page.locator('#edit-display-name').fill('  Octo Renamed  ');
    await page.locator('#edit-platforms-group input[value="Linux"]').uncheck();
    await page.locator('#edit-ue-versions-group input[value="5.7"]').check();
    await page.locator('#edit-tech-stack-input').fill('Niagara, GAS, Replication');
    await page.locator('#edit-tech-stack-input').press('Enter');
    await expect(page.locator('#edit-tech-stack-chips .tech-stack-chip > span')).toHaveText([
      'C++',
      'GAS',
      'Niagara',
      'Replication',
    ]);
    await page.locator('#edit-add-link-btn').click();
    const newRow = page.locator('#edit-links-list .edit-link-row').nth(1);
    await newRow.locator('.edit-link-platform').selectOption('github');
    await newRow.locator('.edit-link-url').fill('https://github.com/octodev');

    await page.getByRole('button', { name: 'Save Profile' }).click();
    await page.waitForURL(`${site.origin}${base}profile/`);

    const puts = sentTo(stubbed, 'PUT', '/api/profile');
    expect(puts).toHaveLength(1);
    expect(puts[0].body).toEqual({
      profileSource: 'custom',
      displayName: 'Octo Renamed',
      bio: 'Gameplay programmer.',
      websiteUrl: 'https://octo.example.com',
      ueVersions: ['5.7', '5.5', '5.4'],
      ueVersion: '5.7',
      platforms: ['Win64'],
      techStack: ['C++', 'GAS', 'Niagara', 'Replication'],
      links: [
        { platform: 'artstation', label: 'Portfolio', url: 'https://artstation.com/octo' },
        { platform: 'github', url: 'https://github.com/octodev' },
      ],
      avatarUrl: 'https://cdn.example.com/avatar.webp',
    } satisfies SavedProfileData);
  });

  test('when they remove a tag and a link and clear the avatar, then the saved profile leaves them out', async ({ page }) => {
    const stubbed = await openSignedIn(
      page,
      memberApi(signedInAs(), {
        'PUT /api/profile': ({ body }) => ({ json: { ok: true, did: MEMBER_DID, atUri: 'at://x/y/self', profile: body } }),
      }),
    );

    await page.getByRole('button', { name: 'Remove GAS' }).click();
    await page.locator('#edit-links-list .edit-link-remove').click();
    await page.locator('#edit-avatar-clear-btn').click();
    await expect(page.locator('#edit-avatar-placeholder')).toBeVisible();

    await page.getByRole('button', { name: 'Save Profile' }).click();
    await page.waitForURL(`${site.origin}${base}profile/`);

    const sent = sentTo(stubbed, 'PUT', '/api/profile')[0].body as SavedProfileData;
    expect(sent.techStack).toEqual(['C++']);
    expect(sent).not.toHaveProperty('links');
    expect(sent).not.toHaveProperty('avatarUrl');
  });

  test('when the Worker rejects the profile as invalid, then each issue is shown as an error and they stay on the page', async ({ page }) => {
    await openSignedIn(
      page,
      memberApi(signedInAs(), {
        'PUT /api/profile': () => ({
          status: 400,
          json: {
            error: 'validation_error',
            issues: [
              { path: 'websiteUrl', message: 'Expected a URI' },
              { path: 'bio', message: 'Grapheme count 3000 exceeds maxGraphemes 2000' },
            ],
          },
        }),
      }),
    );

    await page.getByRole('button', { name: 'Save Profile' }).click();

    await expect(status(page)).toHaveText(
      'websiteUrl: Expected a URI; bio: Grapheme count 3000 exceeds maxGraphemes 2000',
    );
    await expect(status(page)).toHaveAttribute('data-state', 'error');
    await expect(page.getByRole('button', { name: 'Save Profile' })).toBeEnabled();
    expect(new URL(page.url()).pathname).toBe(`${base}profile/edit/`);
  });

  test('when the account is suspended, then the Worker message is shown', async ({ page }) => {
    await openSignedIn(
      page,
      memberApi(signedInAs(), {
        'PUT /api/profile': () => ({
          status: 403,
          json: { error: 'account_suspended', message: 'Account is not permitted to write ATProto records' },
        }),
      }),
    );

    await page.getByRole('button', { name: 'Save Profile' }).click();

    await expect(status(page)).toHaveText('Account is not permitted to write ATProto records');
    await expect(status(page)).toHaveAttribute('data-state', 'error');
  });

  test('when the save fails with no message, then the HTTP status is shown', async ({ page }) => {
    await openSignedIn(page, memberApi(signedInAs(), { 'PUT /api/profile': () => ({ status: 502, json: {} }) }));

    await page.getByRole('button', { name: 'Save Profile' }).click();

    await expect(status(page)).toHaveText('Request failed (502)');
  });

  test('when they unlink GitHub, then the account is refetched and the Link button comes back', async ({ page }) => {
    let me = signedInAs({ githubLink: GITHUB_LINK });
    const stubbed = await openSignedIn(
      page,
      memberApi(me, {
        'GET /api/me': () => ({ json: me }),
        'DELETE /api/github-link': () => {
          me = signedInAs();
          return { json: { ok: true } };
        },
      }),
    );

    await page.getByRole('button', { name: 'Unlink GitHub' }).click();

    await expect(status(page)).toHaveText('GitHub account unlinked.');
    await expect(page.locator('#github-unlinked-box')).toBeVisible();
    await expect(page.locator('#github-linked-box')).toBeHidden();
    expect(sentTo(stubbed, 'DELETE', '/api/github-link')).toHaveLength(1);
  });

  test('when unlinking GitHub fails, then the error is shown and the link stays', async ({ page }) => {
    await openSignedIn(
      page,
      memberApi(signedInAs({ githubLink: GITHUB_LINK }), {
        'DELETE /api/github-link': () => ({ status: 401, json: { error: 'unauthenticated', message: 'Authentication required' } }),
      }),
    );

    await page.getByRole('button', { name: 'Unlink GitHub' }).click();

    await expect(status(page)).toHaveText('Authentication required');
    await expect(status(page)).toHaveAttribute('data-state', 'error');
    await expect(page.locator('#github-linked-box')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Unlink GitHub' })).toBeEnabled();
  });

  test('when they come back from GitHub linking with an error code, then its message is shown', async ({ page }) => {
    await openSignedIn(page, memberApi(signedInAs()), '?githubError=already_linked');

    await expect(status(page)).toHaveText('That GitHub account is already linked to another member.');
    await expect(status(page)).toHaveAttribute('data-state', 'error');
  });

  test('when they come back from GitHub linking successfully, then it says so', async ({ page }) => {
    await openSignedIn(page, memberApi(signedInAs({ githubLink: GITHUB_LINK })), '?githubLinked=1');

    await expect(status(page)).toHaveText('GitHub account linked.');
    await expect(status(page)).toHaveAttribute('data-state', 'info');
  });

  test('when they upload an avatar, then the hosted URL replaces the field and they are told to save', async ({ page }) => {
    const hosted = 'https://awesomeunreal.scottkirvan.com/api/profile-media/abc123/avatar';
    const stubbed = await openSignedIn(
      page,
      memberApi(signedInAs(), { 'POST /api/profile/media': () => ({ json: { ok: true, url: hosted } }) }),
    );

    await page.locator('#edit-avatar-file').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: ONE_PIXEL_PNG });

    await expect(status(page)).toHaveText('Avatar uploaded. Save profile to apply.');
    await expect(page.locator('#edit-avatar-url')).toHaveValue(hosted);
    const uploads = sentTo(stubbed, 'POST', '/api/profile/media');
    expect(uploads).toHaveLength(1);
    expect(uploads[0].query.get('kind')).toBe('avatar');
  });

  test('when the banner upload is refused, then the Worker message is shown and the field is unchanged', async ({ page }) => {
    await openSignedIn(
      page,
      memberApi(signedInAs(), {
        'POST /api/profile/media': () => ({ status: 413, json: { error: 'too_large', message: 'banner image exceeds 2 MB limit' } }),
      }),
    );

    await page.locator('#edit-banner-file').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: ONE_PIXEL_PNG });

    await expect(status(page)).toHaveText('banner image exceeds 2 MB limit');
    await expect(status(page)).toHaveAttribute('data-state', 'error');
    await expect(page.locator('#edit-banner-url')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Save Profile' })).toBeEnabled();
  });
});
