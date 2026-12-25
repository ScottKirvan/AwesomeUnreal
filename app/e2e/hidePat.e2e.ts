import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CatalogOutput } from '../src/lib/types.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const catalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;
const resource = catalog.resources[0];

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

async function savePat(page: Page) {
  await page.goto(`${site.origin}${base}settings/`);
  await page.fill('#pat-input', 'github_pat_test');
  await page.click('#pat-form button[type="submit"]');
}

async function expectAdminMode(page: Page, admin: boolean) {
  await page.goto(`${site.origin}${base}resources/${resource.id}/`);
  await expect(page.locator('#auth-nav-link')).toHaveClass(admin ? /nav-avatar-link/ : /^(?!.*nav-avatar-link)/);
  await expect(page.locator('#admin-refresh-btn')).toBeVisible({ visible: admin });
  await page.goto(`${site.origin}${base}admin/badges/`);
  await expect(page.locator('#pat-state-badge')).toHaveText(
    admin ? 'Admin PAT active' : 'Preview / Download only (no PAT)',
  );
}

test('given a saved PAT, when nothing is hidden, then the site is in admin mode', async ({ page }) => {
  await savePat(page);
  await expectAdminMode(page, true);
});

test('given a saved PAT, when Hide PAT is checked, then the site behaves as a visitor and the PAT stays saved', async ({
  page,
}) => {
  await savePat(page);
  await page.check('#hide-pat-toggle');
  await expect(page.locator('#status-msg')).toContainText('PAT hidden');
  await expectAdminMode(page, false);
  expect(await page.evaluate(() => localStorage.getItem('awesomeue_gh_pat'))).toBe('github_pat_test');
});

test('given a hidden PAT, when Hide PAT is unchecked, then admin mode returns', async ({ page }) => {
  await savePat(page);
  await page.check('#hide-pat-toggle');
  await page.goto(`${site.origin}${base}settings/`);
  await expect(page.locator('#hide-pat-toggle')).toBeChecked();
  await page.uncheck('#hide-pat-toggle');
  await expectAdminMode(page, true);
});
