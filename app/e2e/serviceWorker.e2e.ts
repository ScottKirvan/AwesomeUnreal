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
const readmePath = catalog.resources.find((r) => r.readmeHtmlPath)?.readmeHtmlPath;
const feedSlug = catalog.categories[0]?.slug;

async function waitForActiveServiceWorker(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const worker = registration.active;
    if (worker && worker.state !== 'activated') {
      await new Promise<void>((resolve) =>
        worker.addEventListener('statechange', () => worker.state === 'activated' && resolve()),
      );
    }
    return registration.active?.state ?? 'none';
  });
}

let site: StaticServer;

test.beforeAll(async () => {
  expect(resource, 'the build needs at least one catalog resource').toBeDefined();
  expect(readmePath, 'the build needs at least one README preview').toBeDefined();
  expect(feedSlug, 'the build needs at least one category feed').toBeDefined();
  site = await startStaticServer({ distDir, base });
});

test.afterAll(async () => {
  await site.close();
});

test('given the built site is served, when a browser loads it, then the service worker installs and activates', async ({
  page,
}) => {
  await page.goto(site.origin + base);
  expect(await waitForActiveServiceWorker(page)).toBe('activated');
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(scope).pathname).toBe(base);
});

test.describe('given the service worker is active and the device is offline', () => {
  const offlineTargets = [
    { name: 'the home page', path: () => '', contains: () => 'Awesome Unreal' },
    {
      name: 'a resource detail page that was never opened',
      path: () => `resources/${resource.id}/`,
      contains: () => resource.name,
    },
    { name: 'a README preview', path: () => readmePath!, contains: () => '<' },
    { name: 'catalog.json', path: () => 'catalog.json', contains: () => '"resources"' },
    { name: 'a category feed', path: () => `feeds/${feedSlug}.xml`, contains: () => '<rss' },
  ];

  for (const target of offlineTargets) {
    test(`then ${target.name} loads`, async ({ page, context }) => {
      await page.goto(site.origin + base);
      await waitForActiveServiceWorker(page);
      await context.setOffline(true);

      const response = await page.goto(site.origin + base + target.path());

      expect(response?.status()).toBe(200);
      expect(response?.fromServiceWorker()).toBe(true);
      expect(await response?.text()).toContain(target.contains());
    });
  }
});

test.describe('given the service worker is active and the browser is online', () => {
  test('when a precached page is opened, then it is served from the cache', async ({ page }) => {
    await page.goto(site.origin + base);
    await waitForActiveServiceWorker(page);

    const response = await page.goto(`${site.origin}${base}resources/${resource.id}/`);

    expect(response?.status()).toBe(200);
    expect(response?.fromServiceWorker()).toBe(true);
  });

  test('when a URL that does not exist is opened, then the server answers with the 404 page', async ({
    page,
  }) => {
    await page.goto(site.origin + base);
    await waitForActiveServiceWorker(page);

    const response = await page.goto(`${site.origin}${base}resources/no-such-resource/`);

    expect(response?.status()).toBe(404);
    expect(response?.fromServiceWorker()).toBe(false);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });
});

test.describe('given registration fails', () => {
  let brokenSite: StaticServer;

  test.beforeAll(async () => {
    brokenSite = await startStaticServer({ distDir, base, failingPaths: ['sw.js'] });
  });

  test.afterAll(async () => {
    await brokenSite.close();
  });

  test('when a browser loads the site, then the error is logged to the console', async ({ page }) => {
    const errorLogged = page.waitForEvent('console', {
      predicate: (message) =>
        message.type() === 'error' && message.text().includes('Service worker registration failed'),
      timeout: 15_000,
    });

    await page.goto(brokenSite.origin + base);

    await expect(errorLogged).resolves.toBeTruthy();
  });
});
