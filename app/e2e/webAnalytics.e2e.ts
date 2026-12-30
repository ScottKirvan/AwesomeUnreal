import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { WEB_ANALYTICS_BEACON, webAnalyticsLoader } from '../../web-analytics.mjs';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

for (const page of ['', 'submit/']) {
  test(`given the production build served from a test server, when /${page} loads, then it carries the analytics loader but never loads the beacon`, async ({
    page: browser,
  }) => {
    const requested: string[] = [];
    await browser.route(`${WEB_ANALYTICS_BEACON}*`, (route) => {
      requested.push(route.request().url());
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    });

    await browser.goto(`${site.origin}${base}${page}`);

    const scripts = await browser.locator('script:not([src])').allTextContents();
    expect(scripts.some((text) => text.includes(webAnalyticsLoader('production')!.trim()))).toBe(true);
    await expect(browser.locator(`script[src^="${WEB_ANALYTICS_BEACON}"]`)).toHaveCount(0);
    expect(requested).toEqual([]);
  });
}
