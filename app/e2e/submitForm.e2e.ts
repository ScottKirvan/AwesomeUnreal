import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { groupCategories } from '../src/lib/categories.js';
import type { CatalogOutput } from '../src/lib/types.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };
const catalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;
const groups = groupCategories(catalog.categories);
const firstCategory = groups[0].categories[0].name;

// Cloudflare's always-pass test site key and the dummy token its widgets hand out
// (https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
const SITE_KEY = '1x00000000000000000000AA';
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

// Stands in for challenges.cloudflare.com: render() passes at once, and reset() records
// itself and hands out a fresh token, as the real widget does after a new challenge.
const TURNSTILE_STUB = `
  window.turnstileCalls = { render: [], reset: 0 };
  window.turnstile = {
    render(container, options) {
      window.turnstileCalls.render.push({ sitekey: options.sitekey, action: options.action });
      setTimeout(() => options.callback(${JSON.stringify(DUMMY_TOKEN)}), 0);
      window.turnstileOptions = options;
      return 'widget-1';
    },
    reset() {
      window.turnstileCalls.reset += 1;
      setTimeout(() => window.turnstileOptions.callback(${JSON.stringify(DUMMY_TOKEN)}), 0);
    },
  };
`;

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  expect(groups.length, 'the build needs at least one category').toBeGreaterThan(0);
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

interface Api {
  posted: unknown[];
}

async function stubApi(page: Page, options: { accepting?: boolean; respond?: (route: Route) => Promise<void> } = {}): Promise<Api> {
  const api: Api = { posted: [] };
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STUB }),
  );
  await page.route(`${site.origin}/api/submissions/config`, (route) =>
    route.fulfill({ json: { turnstileSiteKey: SITE_KEY, accepting: options.accepting ?? true } }),
  );
  await page.route(`${site.origin}/api/submissions`, async (route) => {
    api.posted.push(route.request().postDataJSON());
    if (options.respond) return options.respond(route);
    return route.fulfill({ status: 201, json: { id: '4b6c1f0e-0000-4000-8000-000000000001', status: 'received' } });
  });
  return api;
}

async function fillForm(page: Page) {
  await page.fill('#submission-name', 'Rope Physics');
  await page.fill('#submission-url', 'https://github.com/someone/rope-physics');
  await page.selectOption('#submission-category', firstCategory);
  await page.fill('#submission-description', 'Verlet rope simulation for UE5.');
}

test('given the submission form, then its category choices are the catalog categories in their filter groups', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);

  const shown = await page.locator('#submission-category optgroup').evaluateAll((elements) =>
    elements.map((group) => ({
      label: group.getAttribute('label'),
      options: Array.from(group.querySelectorAll('option')).map((o) => o.value),
    })),
  );
  expect(shown).toEqual(groups.map((g) => ({ label: g.label, options: g.categories.map((c) => c.name) })));
});

test('given a visitor who fills in the form and passes Turnstile, when they submit, then the API gets the fields and the token and the form shows it was received', async ({
  page,
}) => {
  const api = await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);
  await fillForm(page);
  await expect(page.locator('#submission-submit')).toBeEnabled();

  await page.click('#submission-submit');

  await expect(page.locator('#submission-status')).toHaveText(
    'Received. Your submission is 4b6c1f0e-0000-4000-8000-000000000001, status: received.',
  );
  await expect(page.locator('#submission-form')).toBeHidden();
  expect(api.posted).toEqual([
    {
      name: 'Rope Physics',
      url: 'https://github.com/someone/rope-physics',
      category: firstCategory,
      description: 'Verlet rope simulation for UE5.',
      turnstileToken: DUMMY_TOKEN,
    },
  ]);
  expect(await page.evaluate(() => (window as unknown as { turnstileCalls: unknown }).turnstileCalls)).toEqual({
    render: [{ sitekey: SITE_KEY, action: 'submit-resource' }],
    reset: 0,
  });
});

test('given a description of 300 characters that include emoji, when it is submitted, then all of it reaches the API', async ({ page }) => {
  const api = await stubApi(page);
  const description = `${'😀'.repeat(150)}${'d'.repeat(150)}`;
  await page.goto(`${site.origin}${base}submit/`);
  await fillForm(page);
  await page.fill('#submission-description', description);
  await expect(page.locator('#submission-description-count')).toHaveText('300 / 300');
  await expect(page.locator('#submission-submit')).toBeEnabled();

  await page.click('#submission-submit');

  await expect(page.locator('#submission-form')).toBeHidden();
  expect((api.posted[0] as { description: string }).description).toBe(description);
});

test('given a description over 300 characters, when it is submitted, then the form says how long it is and nothing is posted', async ({ page }) => {
  const api = await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);
  await fillForm(page);
  await page.fill('#submission-description', 'd'.repeat(301));
  await expect(page.locator('#submission-description-count')).toHaveText('301 / 300');
  await expect(page.locator('#submission-submit')).toBeEnabled();

  await page.click('#submission-submit');

  expect(await page.locator('#submission-description').evaluate((input: HTMLInputElement) => input.validationMessage)).toBe(
    'Description must be at most 300 characters (now 301).',
  );
  await expect(page.locator('#submission-form')).toBeVisible();
  expect(api.posted).toEqual([]);
});

test('given the API refuses a submission, when it answers, then its message is shown and Turnstile is reset for a retry', async ({
  page,
}) => {
  await stubApi(page, {
    respond: (route) =>
      route.fulfill({ status: 409, json: { error: 'duplicate', field: 'url', message: 'This resource is already in the catalog.' } }),
  });
  await page.goto(`${site.origin}${base}submit/`);
  await fillForm(page);

  await page.click('#submission-submit');

  await expect(page.locator('#submission-status')).toHaveText('This resource is already in the catalog.');
  await expect(page.locator('#submission-form')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { turnstileCalls: { reset: number } }).turnstileCalls.reset)).toBe(1);
  await expect(page.locator('#submission-submit')).toBeEnabled();
});

test('given submissions are not configured on the site, then the form says so and cannot be submitted', async ({ page }) => {
  await stubApi(page, { accepting: false });
  await page.goto(`${site.origin}${base}submit/`);

  await expect(page.locator('#submission-status')).toHaveText('Submissions are not open on this site yet.');
  await expect(page.locator('#submission-submit')).toBeDisabled();
});

test('given the site menu, when Suggest New is followed, then it opens the in-app form', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}`);
  await page.click('#hamburger-btn');

  await page.click('#header-menu >> text=Suggest New');

  await expect(page).toHaveURL(`${site.origin}${base}submit/`);
  await expect(page.locator('h1')).toHaveText('Submit a Resource');
});
