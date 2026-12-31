import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GitHubLinkSummary } from '../src/lib/authLoginUi.js';
import type { SavedProfileData } from '../src/lib/profilePage.js';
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

const DID = 'did:plc:editor9';
const LINKED: GitHubLinkSummary = { githubUserId: '4242', githubLogin: 'cam-dev', verifiedAt: '2026-12-01T00:00:00.000Z' };

type Answer = { status: number; json: unknown };

interface Sent {
  method: string;
  path: string;
  contentType: string | null;
  body: Buffer | null;
}

// Stands in for GET /api/me, GET and PUT /api/profile, POST /api/profile/media and
// DELETE /api/github-link, answering as worker/src/{auth,profile}/*.ts do.
async function stubApi(
  page: Page,
  options: {
    displayName?: string;
    githubLink?: GitHubLinkSummary | null;
    saved?: SavedProfileData | null;
    put?: (body: SavedProfileData) => Answer | undefined;
    media?: Answer;
    unlink?: Answer;
  } = {},
) {
  let githubLink = options.githubLink ?? null;
  const sent: Sent[] = [];
  await page.route(
    (url) => url.origin === site.origin && url.pathname.startsWith('/api/'),
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      sent.push({
        method: request.method(),
        path: `${url.pathname}${url.search}`,
        contentType: (await request.headerValue('content-type')) ?? null,
        body: request.postDataBuffer(),
      });
      const answer = ((): Answer => {
        const key = `${request.method()} ${url.pathname}`;
        switch (key) {
          case 'GET /api/me':
            return {
              status: 200,
              json: {
                authenticated: true,
                user: {
                  did: DID,
                  handle: 'editor.example.com',
                  pdsUrl: 'https://pds.example.com',
                  ...(options.displayName ? { displayName: options.displayName } : {}),
                  githubLink,
                  roles: [],
                  opsScopes: [],
                },
              },
            };
          case 'GET /api/profile':
            return { status: 200, json: { did: DID, profile: options.saved ?? null, updatedAt: null } };
          case 'PUT /api/profile': {
            const body = JSON.parse(request.postData()!) as SavedProfileData;
            const profile = { ...body, $type: 'org.awesomeunreal.profile', updatedAt: '2026-12-31T12:00:00.000Z' };
            return options.put?.(body) ?? { status: 200, json: { ok: true, did: DID, atUri: `at://${DID}/org.awesomeunreal.profile/self`, profile } };
          }
          case 'POST /api/profile/media':
            return options.media ?? { status: 200, json: { ok: true, url: `https://media.example.com/api/profile-media/abc/${url.searchParams.get('kind')}` } };
          case 'DELETE /api/github-link': {
            const answer = options.unlink ?? { status: 200, json: { ok: true } };
            if (answer.status === 200) githubLink = null;
            return answer;
          }
          default:
            return { status: 404, json: { error: 'not_found' } };
        }
      })();
      await route.fulfill(answer);
    },
  );
  await page.route('https://media.example.com/**', (route) => route.fulfill({ status: 404 }));
  return sent;
}

const sentProfiles = (sent: Sent[]) =>
  sent.filter((s) => s.method === 'PUT' && s.path === '/api/profile').map((s) => JSON.parse(s.body!.toString('utf8')) as SavedProfileData);

const statusEl = (page: Page) => page.locator('#edit-profile-status');
const linkRows = (page: Page) => page.locator('#edit-links-list .edit-link-row');
const chips = (page: Page) => page.locator('#edit-tech-stack-chips .tech-stack-chip > span:first-child');
const tagInput = (page: Page) => page.getByPlaceholder(/^Add tag/);

// The form fills itself in once the saved profile arrives; typing before then would be overwritten.
async function openEditor(page: Page, query = '') {
  const savedProfileAnswered = page.waitForResponse(
    (res) => res.request().method() === 'GET' && new URL(res.url()).pathname === '/api/profile',
  );
  await page.goto(`${site.origin}${base}profile/edit/${query}`);
  await savedProfileAnswered;
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#edit-authenticated')).toBeVisible();
}

test('given a saved profile, when the editor opens, then every field shows the saved values', async ({ page }) => {
  await stubApi(page, {
    githubLink: LINKED,
    saved: {
      profileSource: 'bsky',
      displayName: 'Cam Dev',
      bio: 'I build cameras.',
      websiteUrl: 'https://cam.example.com',
      avatarUrl: 'https://media.example.com/avatar.webp',
      bannerUrl: 'javascript:alert(1)',
      ueVersions: ['5.4', '5.5'],
      platforms: ['Mac'],
      techStack: ['GAS'],
      links: [
        { platform: 'github', label: 'Code', url: 'https://github.com/cam-dev' },
        { url: 'ftp://not-allowed.example.com' },
      ],
    },
  });
  await openEditor(page);

  await expect(page.getByLabel('Profile Source')).toHaveValue('bsky');
  await expect(page.getByLabel('Display Name')).toHaveValue('Cam Dev');
  await expect(page.getByLabel('Bio')).toHaveValue('I build cameras.');
  await expect(page.getByLabel('Website URL')).toHaveValue('https://cam.example.com');
  await expect(page.locator('#edit-avatar-url')).toHaveValue('https://media.example.com/avatar.webp');
  await expect(page.locator('#edit-avatar-preview')).toHaveAttribute('src', 'https://media.example.com/avatar.webp');
  await expect(page.getByText('No avatar')).toBeHidden();
  await expect(page.locator('#edit-banner-url')).toHaveValue('');
  await expect(page.getByText('No banner')).toBeVisible();

  const checkedUe = page.locator('#edit-ue-versions-group input:checked');
  await expect(checkedUe).toHaveCount(2);
  expect(await checkedUe.evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value))).toEqual(['5.5', '5.4']);
  expect(await page.locator('#edit-platforms-group input:checked').evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value))).toEqual(['Mac']);
  await expect(chips(page)).toHaveText(['GAS']);

  await expect(linkRows(page)).toHaveCount(1);
  await expect(linkRows(page).getByLabel('Link platform')).toHaveValue('github');
  await expect(linkRows(page).getByLabel('Link label')).toHaveValue('Code');
  await expect(linkRows(page).getByLabel('Link URL')).toHaveValue('https://github.com/cam-dev');

  await expect(page.locator('#github-linked-handle')).toHaveText('@cam-dev');
  await expect(page.getByRole('button', { name: 'Unlink GitHub' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Link GitHub Account' })).toBeHidden();
  await expect(statusEl(page)).toBeHidden();
});

test('given no saved profile, when the editor opens, then the display name comes from the signed-in account and everything else is empty', async ({ page }) => {
  await stubApi(page, { displayName: 'From Session', saved: null });
  await openEditor(page);

  await expect(page.getByLabel('Profile Source')).toHaveValue('custom');
  await expect(page.getByLabel('Display Name')).toHaveValue('From Session');
  await expect(page.getByLabel('Bio')).toHaveValue('');
  await expect(page.getByText('No avatar')).toBeVisible();
  await expect(page.locator('#edit-avatar-preview')).toBeHidden();
  await expect(page.locator('#edit-ue-versions-group input:checked')).toHaveCount(0);
  await expect(linkRows(page)).toHaveCount(0);
  await expect(page.locator('#edit-tech-stack-chips')).toBeHidden();
  await expect(page.getByRole('link', { name: 'Link GitHub Account' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unlink GitHub' })).toBeHidden();
});

test('given an edited form, when the member saves, then the profile is sent with only the filled fields and they are taken to their profile', async ({ page }) => {
  const sent = await stubApi(page, { saved: { displayName: 'Old', techStack: ['GAS'] } });
  await page.route(`${site.origin}${base}profile/`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Profile</title>' }));
  await openEditor(page);

  await page.getByLabel('Display Name').fill('  New Name  ');
  await page.getByLabel('Bio').fill('Hello there.');
  await page.locator('#edit-avatar-url').fill('https://media.example.com/me.webp');
  await page.locator('#edit-ue-versions-group').getByLabel('5.3').check();
  await page.locator('#edit-ue-versions-group').getByLabel('5.7').check();
  await page.locator('#edit-platforms-group').getByLabel('Linux').check();

  await tagInput(page).fill(' Niagara, GAS, , Replication ');
  await tagInput(page).press('Enter');
  await expect(chips(page)).toHaveText(['GAS', 'Niagara', 'Replication']);
  await page.getByRole('button', { name: 'Remove GAS' }).click();
  await tagInput(page).fill('Pending tag');

  await page.getByRole('button', { name: '+ Add link' }).click();
  await linkRows(page).nth(0).getByLabel('Link platform').selectOption('youtube');
  await linkRows(page).nth(0).getByLabel('Link URL').fill('https://youtube.com/@me');
  await page.getByRole('button', { name: '+ Add link' }).click();
  await linkRows(page).nth(1).getByLabel('Link label').fill('Blog');
  await linkRows(page).nth(1).getByLabel('Link URL').fill('https://blog.example.com');

  await page.getByRole('button', { name: 'Save Profile' }).click();

  await expect(page).toHaveURL(`${site.origin}${base}profile/`);
  expect(sentProfiles(sent)).toEqual([
    {
      profileSource: 'custom',
      displayName: 'New Name',
      bio: 'Hello there.',
      ueVersions: ['5.7', '5.3'],
      ueVersion: '5.7',
      platforms: ['Linux'],
      techStack: ['Niagara', 'Replication', 'Pending tag'],
      links: [
        { platform: 'youtube', url: 'https://youtube.com/@me' },
        { platform: 'website', label: 'Blog', url: 'https://blog.example.com' },
      ],
      avatarUrl: 'https://media.example.com/me.webp',
    },
  ]);
  expect(await page.evaluate(() => localStorage.getItem('awesomeue_avatar_url'))).toBe('https://media.example.com/me.webp');
});

test('given every field is cleared, when the member saves, then only the profile source is sent and the remembered avatar is forgotten', async ({ page }) => {
  const sent = await stubApi(page, {
    saved: { displayName: 'Old', avatarUrl: 'https://media.example.com/old.webp', links: [{ url: 'https://old.example.com' }] },
  });
  await page.route(`${site.origin}${base}profile/`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Profile</title>' }));
  await openEditor(page);
  await page.evaluate(() => localStorage.setItem('awesomeue_avatar_url', 'https://media.example.com/old.webp'));

  await page.getByLabel('Display Name').fill('');
  await page.locator('#edit-avatar-clear-btn').click();
  await linkRows(page).nth(0).getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Save Profile' }).click();

  await expect(page).toHaveURL(`${site.origin}${base}profile/`);
  expect(sentProfiles(sent)).toEqual([{ profileSource: 'custom' }]);
  expect(await page.evaluate(() => localStorage.getItem('awesomeue_avatar_url'))).toBeNull();
});

test('given a link row with no URL, when the member saves, then the browser blocks the save until the row is filled or removed', async ({ page }) => {
  const sent = await stubApi(page, { saved: null });
  await page.route(`${site.origin}${base}profile/`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Profile</title>' }));
  await openEditor(page);

  await page.getByRole('button', { name: '+ Add link' }).click();
  await page.getByRole('button', { name: 'Save Profile' }).click();

  await expect(linkRows(page).getByLabel('Link URL')).toBeFocused();
  expect(await linkRows(page).getByLabel('Link URL').evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);
  await expect(statusEl(page)).toBeHidden();
  expect(sentProfiles(sent)).toEqual([]);

  await linkRows(page).getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Save Profile' }).click();
  await expect(page).toHaveURL(`${site.origin}${base}profile/`);
  expect(sentProfiles(sent)).toEqual([{ profileSource: 'custom' }]);
});

test('given the server rejects the profile, when the member saves, then the validation issues are shown and they stay on the editor', async ({ page }) => {
  await stubApi(page, {
    saved: null,
    put: () => ({
      status: 400,
      json: {
        error: 'validation_error',
        issues: [
          { path: 'bio', message: 'must be at most 2000 characters' },
          { path: '', message: 'record is invalid' },
        ],
      },
    }),
  });
  await openEditor(page);

  await page.getByLabel('Bio').fill('Too much');
  await page.getByRole('button', { name: 'Save Profile' }).click();

  await expect(statusEl(page)).toHaveText('bio: must be at most 2000 characters; record is invalid');
  await expect(statusEl(page)).toHaveAttribute('data-state', 'error');
  await expect(page.getByRole('button', { name: 'Save Profile' })).toBeEnabled();
  await expect(page).toHaveURL(`${site.origin}${base}profile/edit/`);
});

test('given eight links, then no more can be added until one is removed', async ({ page }) => {
  await stubApi(page, { saved: { links: [{ url: 'https://one.example.com' }, { url: 'https://two.example.com' }] } });
  await openEditor(page);

  const addLink = page.getByRole('button', { name: '+ Add link' });
  for (let i = 0; i < 6; i += 1) await addLink.click();
  await expect(linkRows(page)).toHaveCount(8);
  await expect(addLink).toBeDisabled();

  await linkRows(page).nth(0).getByRole('button', { name: 'Remove' }).click();
  await expect(linkRows(page)).toHaveCount(7);
  await expect(linkRows(page).nth(0).getByLabel('Link URL')).toHaveValue('https://two.example.com');
  await expect(addLink).toBeEnabled();
  await expect(linkRows(page).nth(6).getByLabel('Link platform')).toHaveValue('website');
});

test('given tags typed in bulk, then at most twenty are kept, each cut to 64 characters', async ({ page }) => {
  await stubApi(page, { saved: null });
  await openEditor(page);

  await tagInput(page).fill('x'.repeat(70));
  await tagInput(page).press('Enter');
  await expect(chips(page)).toHaveText(['x'.repeat(64)]);

  await tagInput(page).fill(Array.from({ length: 24 }, (_, i) => `t${i + 1}`).join(','));
  await page.getByRole('button', { name: '+ Add tag' }).click();

  await expect(chips(page)).toHaveCount(20);
  await expect(chips(page).last()).toHaveText('t19');
  await expect(page.getByRole('button', { name: '+ Add tag' })).toBeDisabled();
  await expect(tagInput(page)).toHaveValue('');
  await expect(tagInput(page)).toBeFocused();

  await tagInput(page).fill('one-more');
  await tagInput(page).press(',');
  await expect(chips(page)).toHaveCount(20);
  await expect(tagInput(page)).toHaveValue('');

  await page.getByRole('button', { name: 'Remove t1', exact: true }).click();
  await expect(chips(page)).toHaveCount(19);
  await expect(page.getByRole('button', { name: '+ Add tag' })).toBeEnabled();
});

test('given a typed image URL, then the preview follows it only while it is an http(s) URL, and Clear empties it', async ({ page }) => {
  await stubApi(page, { saved: null });
  await openEditor(page);

  const bannerUrl = page.locator('#edit-banner-url');
  await bannerUrl.fill('https://media.example.com/banner.webp');
  await expect(page.locator('#edit-banner-preview')).toHaveAttribute('src', 'https://media.example.com/banner.webp');
  await expect(page.getByText('No banner')).toBeHidden();

  await bannerUrl.fill('data:image/png;base64,AAAA');
  await expect(page.locator('#edit-banner-preview')).toBeHidden();
  await expect(page.locator('#edit-banner-preview')).not.toHaveAttribute('src', /./);
  await expect(page.getByText('No banner')).toBeVisible();

  await bannerUrl.fill('https://media.example.com/banner.webp');
  await page.locator('#edit-banner-clear-btn').click();
  await expect(bannerUrl).toHaveValue('');
  await expect(page.getByText('No banner')).toBeVisible();
});

async function pngOfSize(page: Page, width: number, height: number): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#3b82f6';
      ctx.fillRect(0, 0, w, h);
      return canvas.toDataURL('image/png');
    },
    [width, height] as const,
  );
  return Buffer.from(dataUrl.split(',')[1]!, 'base64');
}

async function imageSize(page: Page, bytes: Buffer, type: string): Promise<[number, number]> {
  return page.evaluate(
    async ([b64, mime]) => {
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([raw], { type: mime }));
      return [bitmap.width, bitmap.height] as [number, number];
    },
    [bytes.toString('base64'), type] as const,
  );
}

test('given a large avatar image, when the member picks it, then it is shrunk to 512px WebP, uploaded, and its URL put in the form', async ({ page }) => {
  const sent = await stubApi(page, { saved: null });
  await openEditor(page);

  await page.getByLabel('Upload avatar image').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: await pngOfSize(page, 1024, 768) });

  await expect(statusEl(page)).toHaveText('Avatar uploaded. Save profile to apply.');
  await expect(statusEl(page)).toHaveAttribute('data-state', 'info');
  await expect(page.locator('#edit-avatar-url')).toHaveValue('https://media.example.com/api/profile-media/abc/avatar');
  await expect(page.locator('#edit-avatar-preview')).toHaveAttribute('src', 'https://media.example.com/api/profile-media/abc/avatar');
  await expect(page.getByRole('button', { name: 'Save Profile' })).toBeEnabled();

  const upload = sent.find((s) => s.method === 'POST')!;
  expect(upload.path).toBe('/api/profile/media?kind=avatar');
  expect(upload.contentType).toBe('image/webp');
  expect(await imageSize(page, upload.body!, 'image/webp')).toEqual([512, 384]);
});

test('given a large banner image, when the member picks it, then it is shrunk to 1600px wide before upload', async ({ page }) => {
  const sent = await stubApi(page, { saved: null });
  await openEditor(page);

  await page.getByLabel('Upload background banner').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: await pngOfSize(page, 2000, 500) });

  await expect(statusEl(page)).toHaveText('Banner uploaded. Save profile to apply.');
  await expect(page.locator('#edit-banner-url')).toHaveValue('https://media.example.com/api/profile-media/abc/banner');
  const upload = sent.find((s) => s.method === 'POST')!;
  expect(upload.path).toBe('/api/profile/media?kind=banner');
  expect(await imageSize(page, upload.body!, 'image/webp')).toEqual([1600, 400]);
});

test('given the server refuses an upload, when the member picks an image, then its message is shown and the form URL is unchanged', async ({ page }) => {
  await stubApi(page, {
    saved: { avatarUrl: 'https://media.example.com/keep.webp' },
    media: { status: 413, json: { error: 'too_large', message: 'avatar image exceeds 1 MB limit' } },
  });
  await openEditor(page);

  await page.getByLabel('Upload avatar image').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: await pngOfSize(page, 64, 64) });

  await expect(statusEl(page)).toHaveText('avatar image exceeds 1 MB limit');
  await expect(statusEl(page)).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#edit-avatar-url')).toHaveValue('https://media.example.com/keep.webp');
  await expect(page.getByRole('button', { name: 'Save Profile' })).toBeEnabled();
});

test('given a linked GitHub account, when the member unlinks it, then the link button returns', async ({ page }) => {
  const sent = await stubApi(page, { githubLink: LINKED, saved: null });
  await openEditor(page);

  await page.getByRole('button', { name: 'Unlink GitHub' }).click();

  await expect(statusEl(page)).toHaveText('GitHub account unlinked.');
  await expect(page.getByRole('link', { name: 'Link GitHub Account' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unlink GitHub' })).toBeHidden();
  expect(sent.filter((s) => s.method === 'DELETE').map((s) => s.path)).toEqual(['/api/github-link']);
  expect(sent.filter((s) => s.path === '/api/me')).toHaveLength(2);
});

test('given unlinking fails, when the member unlinks GitHub, then the error is shown and the account stays linked', async ({ page }) => {
  await stubApi(page, {
    githubLink: LINKED,
    saved: null,
    unlink: { status: 401, json: { error: 'unauthenticated', message: 'Authentication required' } },
  });
  await openEditor(page);

  await page.getByRole('button', { name: 'Unlink GitHub' }).click();

  await expect(statusEl(page)).toHaveText('Authentication required');
  await expect(statusEl(page)).toHaveAttribute('data-state', 'error');
  await expect(page.getByRole('button', { name: 'Unlink GitHub' })).toBeEnabled();
  await expect(page.locator('#github-linked-handle')).toHaveText('@cam-dev');
});

test('given the member returns from linking GitHub, then the editor says whether it worked', async ({ page }) => {
  await stubApi(page, { githubLink: LINKED, saved: null });

  await openEditor(page, '?githubLinked=1');
  await expect(statusEl(page)).toHaveText('GitHub account linked.');
  await expect(statusEl(page)).toHaveAttribute('data-state', 'info');

  await openEditor(page, '?githubError=already_linked');
  await expect(statusEl(page)).toHaveText('That GitHub account is already linked to another member.');
  await expect(statusEl(page)).toHaveAttribute('data-state', 'error');

  await openEditor(page, '?githubError=something_new');
  await expect(statusEl(page)).toHaveText('GitHub account linking failed. Please try again.');
});

test.describe("when the editor is part of the member's own profile page", () => {
  const ownProfile = async (page: Page) => {
    await page.goto(`${site.origin}${base}profile/?view=edit`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-account-view="edit"]')).toBeVisible();
  };

  test('given the page already loaded the saved profile, then the editor does not fetch it again', async ({ page }) => {
    const sent = await stubApi(page, { saved: { displayName: 'Already Loaded' } });
    await ownProfile(page);

    await expect(page.getByLabel('Display Name')).toHaveValue('Already Loaded');
    expect(sent.filter((s) => s.method === 'GET' && s.path === '/api/profile')).toHaveLength(1);
  });

  test('given an edited name, when the member saves, then they stay on the page and see the profile with the new name', async ({ page }) => {
    const sent = await stubApi(page, { saved: { displayName: 'Before' } });
    await ownProfile(page);

    await page.getByLabel('Display Name').fill('After');
    await page.getByRole('button', { name: 'Save Profile' }).click();

    await expect(page.locator('[data-account-view="public"]')).toBeVisible();
    await expect(page.locator('#mpv-display-name')).toHaveText('After');
    await expect(statusEl(page)).toHaveText('Profile saved.');
    await expect(page).toHaveURL(`${site.origin}${base}profile/`);
    expect(sentProfiles(sent)).toEqual([{ profileSource: 'custom', displayName: 'After' }]);
  });

  test('given the editor is open, when the member presses Cancel, then the public profile is shown without leaving the page', async ({ page }) => {
    await stubApi(page, { saved: null });
    await ownProfile(page);
    await page.evaluate(() => Object.assign(window, { sameDocument: true }));

    await page.getByRole('link', { name: 'Cancel' }).click();

    await expect(page.locator('[data-account-view="public"]')).toBeVisible();
    await expect(page.locator('[data-account-view="edit"]')).toBeHidden();
    expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);
  });

  test('given a linked GitHub account, when the member unlinks it, then the profile header no longer shows it', async ({ page }) => {
    await stubApi(page, { githubLink: LINKED, saved: null });
    await ownProfile(page);
    await expect(page.locator('#mpv-github-pill')).toHaveText('GitHub @cam-dev');

    await page.getByRole('button', { name: 'Unlink GitHub' }).click();
    await expect(statusEl(page)).toHaveText('GitHub account unlinked.');

    await expect(page.locator('#mpv-github-pill')).toBeHidden();
  });
});
