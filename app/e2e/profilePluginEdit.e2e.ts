import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuthorMetaEntry } from '../src/lib/maintainerControls.js';
import type { CatalogOutput, CatalogResource } from '../src/lib/types.js';
import { expect, test, type Page } from './pageErrors.js';
import {
  MEMBER_DID,
  SIGNED_OUT,
  sentTo,
  setSignedInHint,
  signedInAs,
  stubApi,
  type ApiHandlers,
} from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };
const catalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base });
});

test.afterAll(async () => {
  await site.close();
});

const ORBIT_ID = 'fixture-cams-orbitcamerakit-d3a17a';
const orbit = catalog.resources.find((r) => r.id === ORBIT_ID);
if (!orbit) throw new Error(`${ORBIT_ID} is missing from the fixture catalog`);

const RESOURCE: CatalogResource = {
  ...orbit,
  fundingLinks: [{ platform: 'github', url: 'https://github.com/sponsors/fixture-cams' }],
};

const META: AuthorMetaEntry = {
  subjectUrl: RESOURCE.subjectUrl,
  authorDid: MEMBER_DID,
  tagline: 'Orbit, follow and rail cameras.',
  category: 'Effects',
  docsUrl: 'https://docs.example.com/orbit',
  ueVersions: ['5.7'],
  platforms: ['Win64', 'Mac'],
  hideSupportLinks: true,
  supportLinks: [{ platform: 'ko-fi', url: 'https://ko-fi.com/cams' }],
  socialImageUrl: 'https://cdn.example.com/orbit-social.png',
  chipIcon: 'wrench',
  chipColor: 'amber',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

function editorApi(meta: AuthorMetaEntry | null, extra: ApiHandlers = {}): ApiHandlers {
  return {
    'GET /api/me': () => ({ json: signedInAs({ roles: ['maintainer'] }) }),
    [`GET /api/resources/${ORBIT_ID}`]: () => ({ json: { resource: RESOURCE, images: [] } }),
    'GET /api/author-meta': () => ({ json: { ok: true, authorMeta: meta } }),
    ...extra,
  };
}

async function openEditor(page: Page, handlers: ApiHandlers, query = `?id=${ORBIT_ID}`) {
  await setSignedInHint(page, site.origin);
  const stubbed = await stubApi(page, site.origin, handlers);
  await page.goto(`${site.origin}${base}profile/plugin/edit/${query}`);
  return stubbed;
}

// The author-meta answer is the last thing applied; it re-renders the icon grid.
async function openLoadedEditor(page: Page, meta: AuthorMetaEntry | null, extra: ApiHandlers = {}) {
  const stubbed = await openEditor(page, editorApi(meta, extra));
  await expect(page.locator('#plugin-edit-heading')).toHaveText(`Edit ${RESOURCE.name}`);
  await expect.poll(() => sentTo(stubbed, 'GET', '/api/author-meta').length).toBe(1);
  await expect(page.locator('#edit-chip-icon-grid .is-selected')).toHaveCount(1);
  return stubbed;
}

const checked = (page: Page, name: string) =>
  page.locator(`input[name="${name}"]:checked`).evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value));

const supportRows = (page: Page) =>
  page.locator('#edit-support-links-list .support-link-row').evaluateAll((rows) =>
    rows.map((row) => ({
      platform: (row.querySelector('.support-platform-input') as HTMLInputElement).value,
      url: (row.querySelector('.support-url-input') as HTMLInputElement).value,
    })),
  );

test.describe('given a signed-out visitor on /profile/plugin/edit/', () => {
  test('when the page loads, then it asks them to sign in and shows no form', async ({ page }) => {
    const stubbed = await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/plugin/edit/?id=${ORBIT_ID}`);

    await expect(page.getByRole('heading', { name: 'Sign in with ATProto to edit your listing' })).toBeVisible();
    await expect(page.locator('#plugin-edit-loading')).toBeHidden();
    await expect(page.locator('#plugin-edit-authenticated')).toBeHidden();
    expect(stubbed.requests.map((r) => r.path)).toEqual(['/api/me']);
  });

  test('when they press Sign in with ATProto, then the login dialog opens', async ({ page }) => {
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/plugin/edit/?id=${ORBIT_ID}`);

    await page.locator('#plugin-edit-signin-btn').click();
    await expect(page.locator('#login-dialog')).toBeVisible();
  });
});

test.describe('given a signed-in maintainer on /profile/plugin/edit/', () => {
  test('when no ?id is given, then it says the plugin was not found', async ({ page }) => {
    await openEditor(page, editorApi(null), '');

    await expect(page.getByRole('heading', { name: 'Plugin not found' })).toBeVisible();
    await expect(page.locator('#plugin-edit-form')).toBeHidden();
  });

  test('when the Worker has no such listing, then it says the plugin was not found and loads no metadata', async ({ page }) => {
    const stubbed = await openEditor(page, editorApi(null), '?id=no-such-listing');

    await expect(page.getByRole('heading', { name: 'Plugin not found' })).toBeVisible();
    await expect(page.locator('#plugin-edit-form')).toBeHidden();
    await expect(page.locator('#back-to-plugin-link')).toHaveAttribute('href', '/profile/plugin/?id=no-such-listing');
    expect(sentTo(stubbed, 'GET', '/api/author-meta')).toHaveLength(0);
  });

  test('when the listing has no saved metadata, then the form starts from the catalog entry', async ({ page }) => {
    const stubbed = await openLoadedEditor(page, null);

    await expect(page.locator('#plugin-edit-meta')).toHaveText('Camera · github.com/fixture-cams/OrbitCameraKit');
    await expect(page.locator('#edit-view-listing-link')).toHaveAttribute('href', `/resources/${ORBIT_ID}/`);
    await expect(page.locator('#back-to-plugin-link')).toHaveAttribute('href', `/profile/plugin/?id=${ORBIT_ID}`);
    await expect(page.locator('#cancel-edit-link')).toHaveAttribute('href', `/profile/plugin/?id=${ORBIT_ID}`);

    await expect(page.locator('#edit-category')).toHaveValue('Camera');
    await expect(page.locator('#edit-tagline')).toHaveValue(RESOURCE.description);
    await expect(page.locator('#edit-docs-url')).toHaveValue('');
    await expect(page.locator('#edit-social-image-url')).toHaveValue('');
    await expect(page.locator('#edit-hide-support')).not.toBeChecked();
    expect(await checked(page, 'ue-version')).toEqual(['5.5', '5.4']);
    expect(await checked(page, 'platform')).toEqual([]);
    expect(await supportRows(page)).toEqual([{ platform: 'github', url: 'https://github.com/sponsors/fixture-cams' }]);
    await expect(page.locator('#edit-chip-icon-grid .is-selected')).toHaveText('Auto');
    await expect(page.locator('#edit-chip-color')).toHaveValue('');
    expect(sentTo(stubbed, 'GET', '/api/author-meta').map((r) => r.query.get('subjectUrl'))).toEqual([RESOURCE.subjectUrl]);
  });

  test('when the listing has saved metadata, then it overrides the catalog values in the form', async ({ page }) => {
    await openLoadedEditor(page, META);

    await expect(page.locator('#edit-category')).toHaveValue('Effects');
    await expect(page.locator('#edit-tagline')).toHaveValue('Orbit, follow and rail cameras.');
    await expect(page.locator('#edit-docs-url')).toHaveValue('https://docs.example.com/orbit');
    await expect(page.locator('#edit-social-image-url')).toHaveValue('https://cdn.example.com/orbit-social.png');
    await expect(page.locator('#edit-hide-support')).toBeChecked();
    expect(await checked(page, 'ue-version')).toEqual(['5.7']);
    expect(await checked(page, 'platform')).toEqual(['Win64', 'Mac']);
    expect(await supportRows(page)).toEqual([{ platform: 'ko-fi', url: 'https://ko-fi.com/cams' }]);
    await expect(page.locator('#edit-chip-icon-grid .is-selected')).toHaveAttribute('aria-label', 'Icon: wrench');
    await expect(page.locator('#edit-chip-color')).toHaveValue('amber');
  });

  test('when loading the saved metadata fails, then the catalog values stay in the form', async ({ page }) => {
    await openLoadedEditor(page, null, { 'GET /api/author-meta': () => ({ status: 500, json: { error: 'internal' } }) });

    await expect(page.locator('#edit-category')).toHaveValue('Camera');
    await expect(page.locator('#edit-tagline')).toHaveValue(RESOURCE.description);
  });

  test('when they change the listing and save, then the overrides are PUT and it says Saved.', async ({ page }) => {
    const stubbed = await openLoadedEditor(page, null, {
      'PUT /api/author-meta': ({ body }) => ({
        json: {
          ok: true,
          atUri: `at://${MEMBER_DID}/org.awesomeunreal.authorMeta/x`,
          authorMeta: { ...(body as object), authorDid: MEMBER_DID, updatedAt: '2026-12-21T00:00:00.000Z' },
        },
      }),
    });

    await page.locator('#edit-category').selectOption('Effects');
    await page.locator('#edit-tagline').fill('  Better cameras.  ');
    await page.locator('#edit-docs-url').fill('https://docs.example.com/orbit');
    await page.locator('#edit-ue-versions').getByRole('checkbox', { name: '5.4' }).uncheck();
    await page.locator('#edit-platforms').getByRole('checkbox', { name: 'Linux' }).check();
    await page.getByRole('button', { name: '+ Add support link' }).click();
    const added = page.locator('#edit-support-links-list .support-link-row').nth(1);
    await added.locator('.support-platform-input').fill('ko-fi');
    await added.locator('.support-url-input').fill('https://ko-fi.com/cams');
    await page.getByRole('button', { name: 'Icon: layers' }).click();
    await page.locator('#edit-chip-color').selectOption('teal');
    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect(page.locator('#plugin-edit-feedback')).toHaveText('Saved.');
    expect(sentTo(stubbed, 'PUT', '/api/author-meta').map((r) => r.body)).toEqual([
      {
        subjectUrl: RESOURCE.subjectUrl,
        category: 'Effects',
        tagline: 'Better cameras.',
        docsUrl: 'https://docs.example.com/orbit',
        ueVersions: ['5.5'],
        platforms: ['Linux'],
        supportLinks: [
          { platform: 'github', url: 'https://github.com/sponsors/fixture-cams' },
          { platform: 'ko-fi', url: 'https://ko-fi.com/cams' },
        ],
        chipIcon: 'layers',
        chipColor: 'teal',
      },
    ]);
  });

  test('when they save without changing anything, then the catalog values the form started from are sent as overrides', async ({ page }) => {
    const stubbed = await openLoadedEditor(page, null, {
      'PUT /api/author-meta': ({ body }) => ({
        json: { ok: true, atUri: 'at://x/y/z', authorMeta: { ...(body as object), authorDid: MEMBER_DID, updatedAt: '2026-12-21T00:00:00.000Z' } },
      }),
    });

    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect(page.locator('#plugin-edit-feedback')).toHaveText('Saved.');
    expect(sentTo(stubbed, 'PUT', '/api/author-meta').map((r) => r.body)).toEqual([
      {
        subjectUrl: RESOURCE.subjectUrl,
        category: 'Camera',
        tagline: RESOURCE.description,
        ueVersions: ['5.5', '5.4'],
        supportLinks: [{ platform: 'github', url: 'https://github.com/sponsors/fixture-cams' }],
      },
    ]);
  });

  test('when they hide support links and remove every row, then only the hide flag is sent', async ({ page }) => {
    const stubbed = await openLoadedEditor(page, null, {
      'PUT /api/author-meta': ({ body }) => ({
        json: { ok: true, atUri: 'at://x/y/z', authorMeta: { ...(body as object), authorDid: MEMBER_DID, updatedAt: '2026-12-21T00:00:00.000Z' } },
      }),
    });

    await page.locator('#edit-hide-support').check();
    await page.locator('#edit-support-links-list').getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect(page.locator('#plugin-edit-feedback')).toHaveText('Saved.');
    const sent = sentTo(stubbed, 'PUT', '/api/author-meta')[0].body as Record<string, unknown>;
    expect(sent.hideSupportLinks).toBe(true);
    expect(sent).not.toHaveProperty('supportLinks');
  });

  test('when the Worker refuses the edit, then its message is shown', async ({ page }) => {
    await openLoadedEditor(page, null, {
      'PUT /api/author-meta': () => ({
        status: 403,
        json: { error: 'forbidden', message: 'Account is not permitted to edit metadata for this listing' },
      }),
    });

    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect(page.locator('#plugin-edit-feedback')).toHaveText('Account is not permitted to edit metadata for this listing');
  });

  test('when the Worker rejects a field, then the first issue is shown', async ({ page }) => {
    await openLoadedEditor(page, null, {
      'PUT /api/author-meta': () => ({
        status: 400,
        json: { error: 'validation_error', issues: [{ path: 'docsUrl', message: 'Expected a URI' }] },
      }),
    });

    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect(page.locator('#plugin-edit-feedback')).toHaveText('Expected a URI');
  });

  test('when they sign out, then the session is ended and they land on /profile/', async ({ page }) => {
    const logouts: string[] = [];
    await page.route(`${site.origin}/oauth/logout`, async (route) => {
      logouts.push(route.request().method());
      await route.fulfill({ json: { ok: true } });
    });
    await openLoadedEditor(page, null);

    await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
    await page.waitForURL(`${site.origin}${base}profile/`);

    expect(logouts).toEqual(['POST']);
  });
});
