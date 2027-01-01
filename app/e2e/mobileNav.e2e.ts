import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { setSignedInHint, signedInAs, stubApi } from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

async function isOnTop(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).first().evaluate((el) => {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit !== null && (hit === el || el.contains(hit));
  });
}

test.describe('given a phone', () => {
  test.use({ viewport: PHONE });

  test('then the side ribbon is hidden and the bottom bar shows Home, Plugins, News, Stacks and More', async ({ page }) => {
    await page.goto(`${site.origin}${base}news/`);
    await expect(page.locator('#hub-left-rail')).toBeHidden();
    await expect(page.locator('#hamburger-btn')).toBeHidden();
    const bar = page.locator('#bottom-tabs');
    await expect(bar).toBeVisible();
    await expect(bar.locator('.bottom-tab')).toHaveText(['Home', 'Plugins', 'News', 'Stacks', 'More']);
    await expect(bar.getByRole('link', { name: 'News' })).toHaveAttribute('aria-current', 'page');
    await expect(bar.getByRole('link', { name: 'Plugins' })).toHaveAttribute('href', `${base}?categoryGroup=plugins`);
  });

  test('when More is tapped, then the menu opens above the bar, uncovered, with the rest of the destinations', async ({ page }) => {
    await page.goto(`${site.origin}${base}`);
    const more = page.locator('#bottom-tabs-more');
    await more.click();
    const menu = page.locator('#header-menu');
    await expect(menu).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    for (const name of ['Resources', 'Reviews', 'Underground', 'Au Universe', 'Suggest New']) {
      await expect(menu.getByRole('link', { name })).toBeVisible();
    }
    for (const item of await menu.locator('.dropdown-item:visible').all()) {
      expect(await item.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return hit !== null && (hit === el || el.contains(hit));
      })).toBe(true);
    }
    const menuBox = await menu.boundingBox();
    const barBox = await page.locator('#bottom-tabs').boundingBox();
    expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(barBox!.y);

    await page.mouse.click(10, 300);
    await expect(menu).toBeHidden();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  test('given a signed-in member, when More is tapped, then Sign Out is red and set apart from the item above it', async ({ page }) => {
    await setSignedInHint(page, site.origin);
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: signedInAs() }) });
    await page.goto(`${site.origin}${base}`);
    await page.locator('#bottom-tabs-more').click();
    const menu = page.locator('#header-menu');
    const signOut = menu.getByRole('button', { name: 'Sign Out', exact: true });
    await expect(signOut).toBeVisible();
    await expect(signOut).toHaveCSS('color', 'rgb(239, 68, 68)');

    const items = await menu.locator('.dropdown-item:visible').all();
    const above = await items[items.length - 2].boundingBox();
    const signOutBox = await signOut.boundingBox();
    expect(signOutBox!.y - (above!.y + above!.height)).toBeGreaterThanOrEqual(16);
    expect(await isOnTop(page, '#auth-logout-btn')).toBe(true);
  });

  test('given the homepage, when Plugins is tapped, then the catalog opens in place and Plugins becomes the current tab', async ({ page }) => {
    await page.goto(`${site.origin}${base}`);
    const bar = page.locator('#bottom-tabs');
    await bar.getByRole('link', { name: 'Plugins' }).click();
    await expect(page.locator('#home-catalog-panel')).toBeVisible();
    await expect(bar.getByRole('link', { name: 'Plugins' })).toHaveAttribute('aria-current', 'page');
    await expect(bar.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current', 'page');
  });

  test('then the end of the page is not hidden behind the bar', async ({ page }) => {
    await page.goto(`${site.origin}${base}news/`);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const footer = page.locator('footer').last();
    await expect(footer).toBeVisible();
    expect(await isOnTop(page, 'footer a')).toBe(true);
  });
});

test.describe('given a desktop', () => {
  test.use({ viewport: DESKTOP });

  test('then the side ribbon and the hamburger show, and the bottom bar does not', async ({ page }) => {
    await page.goto(`${site.origin}${base}news/`);
    await expect(page.locator('#hub-left-rail')).toBeVisible();
    await expect(page.locator('#hamburger-btn')).toBeVisible();
    await expect(page.locator('#bottom-tabs')).toBeHidden();
  });

  test('when the hamburger opens, then the phone-only destinations are not repeated there', async ({ page }) => {
    await page.goto(`${site.origin}${base}news/`);
    await page.locator('#hamburger-btn').click();
    await expect(page.locator('#header-menu').getByRole('link', { name: 'Resources' })).toBeHidden();
    expect(await isOnTop(page, '#header-menu .dropdown-item')).toBe(true);
  });
});
