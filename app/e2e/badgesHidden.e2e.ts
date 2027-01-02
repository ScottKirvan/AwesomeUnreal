import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { QueuePage } from '../src/lib/adminQueue.js';
import { expect, test, type Page } from './pageErrors.js';
import { setSignedInHint, signedInAs, stubApi } from './signedInApi.js';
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

const EDITOR = signedInAs({ did: 'did:plc:editor1', handle: 'editor.example.com', roles: ['editor'] });

const EMPTY_QUEUE: QueuePage = {
  editor: { did: 'did:plc:editor1', handle: 'editor.example.com' },
  view: 'needs_action',
  total: 0,
  offset: 0,
  limit: 50,
  submissions: [],
  categories: [],
  deploys: true,
};

async function signInAsEditor(page: Page) {
  await setSignedInHint(page, site.origin);
  return stubApi(page, site.origin, {
    'GET /api/me': () => ({ json: EDITOR }),
    'GET /api/admin/queue': () => ({ json: EMPTY_QUEUE }),
    'GET /api/members': () => ({ json: { ok: true, members: [] } }),
    'GET /api/profile': (request) => ({ json: { did: request.query.get('did'), profile: null, updatedAt: null } }),
    'GET /api/reviews': () => ({ json: { ok: true, reviews: [] } }),
    'GET /api/stacks': () => ({ json: { ok: true, stacks: [] } }),
  });
}

const badgeImages = (page: Page) => page.locator('img[src*="/badges/"]');

test.describe('given a signed-in editor, while member badges are hidden', () => {
  test('when they open the menu, then it has the editor links but no Badge Manager', async ({ page }) => {
    await signInAsEditor(page);
    await page.goto(`${site.origin}${base}admin/`);
    await page.getByRole('button', { name: 'Menu' }).click();

    const menu = page.locator('#header-menu');
    await expect(menu.getByRole('link', { name: 'Curation Queue (admin)' })).toBeVisible();
    await expect(page.locator('#nav-badges-link')).toHaveCount(0);
    await expect(menu.getByText('Badge Manager')).toHaveCount(0);
  });

  test('when they open the admin dashboard, then its quick links have no Badge Manager', async ({ page }) => {
    await signInAsEditor(page);
    await page.goto(`${site.origin}${base}admin/`);

    const quickLinks = page.locator('#admin-quick-links');
    await expect(quickLinks.getByRole('link', { name: 'Curation Queue' })).toBeVisible();
    await expect(page.getByText('Badge Manager')).toHaveCount(0);
    await expect(page.locator('a[href*="admin/badges"]')).toHaveCount(0);
  });

  test('when they go to /admin/badges/, then it is not a page', async ({ page }) => {
    await signInAsEditor(page);
    const response = await page.goto(`${site.origin}${base}admin/badges/`);

    expect(response?.status()).toBe(404);
    await expect(page.locator('#badges-workspace')).toHaveCount(0);
  });

  test('when they ask for the badge manifest or icon, then neither is served', async ({ page }) => {
    for (const file of ['badges/manifest.json', 'badges/default.svg']) {
      const response = await page.request.get(`${site.origin}${base}${file}`);
      expect(response.status(), file).toBe(404);
    }
  });

  test('when they open the Members directory, then no member card shows earned badges', async ({ page }) => {
    await signInAsEditor(page);
    await page.goto(`${site.origin}${base}members/`);

    await expect(page.locator('#members-workspace')).toBeVisible();
    await expect(page.locator('#members-grid .member-card').first()).toBeVisible();
    await expect(page.locator('.member-badge-strip')).toHaveCount(0);
    await expect(page.locator('[aria-label="Earned badges"]')).toHaveCount(0);
    await expect(badgeImages(page)).toHaveCount(0);
  });

  test('when they open a maintainer page, then it shows no earned badges', async ({ page }) => {
    await signInAsEditor(page);
    await page.goto(`${site.origin}${base}members/fixture-cams/`);

    await expect(page.getByRole('heading', { name: 'Maintained' })).toBeVisible();
    await expect(badgeImages(page)).toHaveCount(0);
    await expect(page.locator('[aria-label="Earned badges"]')).toHaveCount(0);
  });
});
