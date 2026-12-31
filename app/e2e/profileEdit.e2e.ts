import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SavedProfileData } from '../src/lib/profilePage.js';
import { expect, test, type Page } from './pageErrors.js';
import {
  MEMBER_DID,
  SIGNED_OUT,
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

async function openSignedIn(page: Page, handlers: ApiHandlers) {
  await setSignedInHint(page, site.origin);
  await stubApi(page, site.origin, handlers);
  await page.goto(`${site.origin}${base}profile/edit/`);
  await expect(page.locator('#edit-display-name')).toHaveValue(/./);
}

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
  test('when they have no GitHub link, then the Link GitHub Account button returns them here afterwards', async ({ page }) => {
    await openSignedIn(page, memberApi(signedInAs()));

    await expect(page.locator('#github-linked-box')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Link GitHub Account' })).toHaveAttribute(
      'href',
      `/oauth/github/login?returnTo=${encodeURIComponent('/profile/edit/')}`,
    );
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
});
