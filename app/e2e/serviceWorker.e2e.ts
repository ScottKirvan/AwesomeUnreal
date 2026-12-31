import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { siteAddress } from '../../site-address.mjs';
import type { CatalogOutput } from '../src/lib/types.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const catalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;

const resource = catalog.resources[0];
const readmePath = catalog.resources.find((r) => r.readmeHtmlPath)?.readmeHtmlPath;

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

// Served by the Worker on the Cloudflare host, at the origin's root whatever the app base.
const workerRoutes = ['/api/catalog', '/api/admin/images', '/mcp', '/feeds/rss.xml', '/admin/', '/admin/images'];

let site: StaticServer;

test.beforeAll(async () => {
  expect(resource, 'the build needs at least one catalog resource').toBeDefined();
  expect(readmePath, 'the build needs at least one README preview').toBeDefined();
  expect(base, 'dist was built for another address than site-address.mjs').toBe(
    siteAddress().appBase,
  );
  site = await startStaticServer({ distDir, base, dynamicPaths: workerRoutes });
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

async function cachesHolding(page: Page, url: string): Promise<{ precache: boolean; runtime: boolean }> {
  return page.evaluate(async (target) => {
    const found = { precache: false, runtime: false };
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      const hit = await cache.match(target, { ignoreSearch: true });
      if (hit && name.includes('precache')) found.precache = true;
      if (hit && !name.includes('precache')) found.runtime = true;
    }
    return found;
  }, url);
}

const openedBefore = [
  {
    name: 'a resource detail page',
    path: () => `resources/${resource.id}/`,
    contains: () => resource.name,
  },
  { name: 'a README preview', path: () => readmePath!, contains: () => '<' },
  { name: 'the Catalog Explorer', path: () => 'explore/', contains: () => 'id="card-grid"' },
];

test.afterEach(() => {
  site.overrides.clear();
  site.redirects.clear();
});

test.describe('given the service worker is active and the device is offline', () => {
  test('when the home page was opened before, then it loads from the cache it was saved to, not the precache', async ({
    page,
    context,
  }) => {
    await page.goto(site.origin + base);
    await waitForActiveServiceWorker(page);
    await page.goto(site.origin + base);
    expect(await cachesHolding(page, site.origin + base)).toEqual({ precache: false, runtime: true });
    await context.setOffline(true);

    const response = await page.goto(site.origin + base);

    expect(response?.status()).toBe(200);
    expect(response?.fromServiceWorker()).toBe(true);
    expect(await response?.text()).toContain('Awesome Unreal');
  });

  for (const target of openedBefore) {
    test(`when ${target.name} was opened before, then it loads from the cache it was saved to`, async ({
      page,
      context,
    }) => {
      const url = site.origin + base + target.path();
      await page.goto(site.origin + base);
      await waitForActiveServiceWorker(page);
      await page.goto(url);
      expect(await cachesHolding(page, url)).toEqual({ precache: false, runtime: true });
      await context.setOffline(true);

      const response = await page.goto(url);

      expect(response?.status()).toBe(200);
      expect(response?.fromServiceWorker()).toBe(true);
      expect(await response?.text()).toContain(target.contains());
    });

    test(`when ${target.name} was never opened, then no cached copy exists and the browser shows its offline error`, async ({
      page,
      context,
    }) => {
      const url = site.origin + base + target.path();
      await page.goto(site.origin + base);
      await waitForActiveServiceWorker(page);
      expect(await cachesHolding(page, url)).toEqual({ precache: false, runtime: false });
      await context.setOffline(true);

      await expect(page.goto(url)).rejects.toThrow(/ERR_INTERNET_DISCONNECTED|ERR_FAILED/);
    });
  }
});

test.describe('given the service worker is active and the browser is online', () => {
  test('when a page loads, then it asks the browser to check for a newer service worker', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const counter = window as unknown as { swUpdateChecks: number };
      counter.swUpdateChecks = 0;
      const update = ServiceWorkerRegistration.prototype.update;
      ServiceWorkerRegistration.prototype.update = function (this: ServiceWorkerRegistration) {
        counter.swUpdateChecks += 1;
        return update.call(this);
      };
    });
    await page.goto(site.origin + base);
    await waitForActiveServiceWorker(page);

    await page.goto(site.origin + base);

    await expect
      .poll(() => page.evaluate(() => (window as unknown as { swUpdateChecks: number }).swUpdateChecks))
      .toBeGreaterThan(0);
  });

  test('when the home page has changed on the server, then the new version is shown, not an older copy', async ({
    page,
  }) => {
    await page.goto(site.origin + base);
    await waitForActiveServiceWorker(page);
    site.overrides.set('', '<!doctype html><title>Redeployed</title><p>redeployed-marker</p>');
    const requestsBefore = site.requests.length;

    const response = await page.goto(site.origin + base);

    expect(response?.status()).toBe(200);
    expect(site.requests.slice(requestsBefore)).toContain('');
    expect(await response?.text()).toContain('redeployed-marker');
  });

  for (const target of openedBefore) {
    test(`when ${target.name} that was opened before has changed on the server, then the new version is shown`, async ({
      page,
    }) => {
      const url = site.origin + base + target.path();
      await page.goto(site.origin + base);
      await waitForActiveServiceWorker(page);
      await page.goto(url);
      site.overrides.set(target.path(), '<!doctype html><title>Redeployed</title><p>redeployed-marker</p>');

      const response = await page.goto(url);

      expect(response?.status()).toBe(200);
      expect(await response?.text()).toContain('redeployed-marker');
    });
  }

  test('when a page opened before has moved on the server, then the browser follows the redirect with its query, not the cached copy', async ({
    page,
  }) => {
    await page.goto(site.origin + base);
    await waitForActiveServiceWorker(page);
    site.overrides.set('preview/home/', '<!doctype html><title>Old</title><p>old-page-marker</p>');
    await page.goto(`${site.origin}${base}preview/home/`);
    expect((await cachesHolding(page, `${site.origin}${base}preview/home/`)).runtime).toBe(true);
    site.overrides.clear();
    site.redirects.set('preview/home/', 'explore/');

    for (const search of ['', '?q=foo&sort=popular']) {
      const response = await page.goto(`${site.origin}${base}preview/home/${search}`);

      expect(response?.status(), search).toBe(200);
      expect(response?.url(), search).toBe(`${site.origin}${base}explore/${search}`);
      expect(await response?.text(), search).not.toContain('old-page-marker');
      await expect(page.locator('#card-grid')).toBeAttached();
    }
  });

  test('when Worker routes are fetched and opened, then none of them is saved to any cache', async ({
    page,
  }) => {
    await page.goto(site.origin + base);
    await waitForActiveServiceWorker(page);

    for (const route of workerRoutes) {
      const url = `${site.origin}${route}?q=x`;
      const status = await page.evaluate(async (target) => (await fetch(target)).status, url);
      expect(status, route).toBe(200);
    }
    for (const route of workerRoutes) {
      const response = await page.goto(`${site.origin}${route}?q=y`);
      expect(response?.status(), route).toBe(200);
    }
    await page.goto(site.origin + base);

    for (const route of workerRoutes) {
      expect(await cachesHolding(page, site.origin + route), route).toEqual({
        precache: false,
        runtime: false,
      });
    }
  });

  test('when a URL that does not exist is opened, then the server answers with the 404 page', async ({
    page,
  }) => {
    await page.goto(site.origin + base);
    await waitForActiveServiceWorker(page);

    const response = await page.goto(`${site.origin}${base}resources/no-such-resource/`);

    expect(response?.status()).toBe(404);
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
