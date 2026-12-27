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
  previewed: string[];
}

interface PreviewReply {
  status?: number;
  json?: unknown;
}
type PreviewAnswer = PreviewReply | ((url: string) => Promise<PreviewReply>);

// What GET /api/submissions/preview answers for the repository most tests submit, as the
// Worker does when GitHub can be read.
const ROPE_PREVIEW = { nameSource: 'github', name: 'Rope-Physics', description: 'Verlet rope simulation, as GitHub describes it.' };

function defaultPreview(url: string): PreviewReply {
  if (url === 'https://github.com/someone/rope-physics') return { json: ROPE_PREVIEW };
  return { json: { nameSource: 'submitter', name: null, description: '' } };
}

async function stubApi(
  page: Page,
  options: { accepting?: boolean; respond?: (route: Route) => Promise<void>; preview?: PreviewAnswer } = {},
): Promise<Api> {
  const api: Api = { posted: [], previewed: [] };
  await page.route(
    (url) => url.origin === site.origin && url.pathname === '/api/submissions/preview',
    async (route) => {
      const asked = new URL(route.request().url()).searchParams.get('url') ?? '';
      api.previewed.push(asked);
      const preview = options.preview;
      const answer = typeof preview === 'function' ? await preview(asked) : (preview ?? defaultPreview(asked));
      return route.fulfill({ status: answer.status ?? 200, json: answer.json ?? {} });
    },
  );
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

// The visitor enters the URL; the form fills in the rest it can.
async function fillForm(page: Page) {
  await page.fill('#submission-url', 'https://github.com/someone/rope-physics');
  await expect(page.locator('#submission-name')).toHaveValue('Rope-Physics');
  await page.selectOption('#submission-category', firstCategory);
  await page.fill('#submission-description', 'Verlet rope simulation for UE5.');
}

const turnstileReady = (page: Page) =>
  expect.poll(() => page.evaluate(() => (window as unknown as { turnstileCalls?: { render: unknown[] } }).turnstileCalls?.render.length ?? 0)).toBe(1);

const dependentFields = ['#submission-name', '#submission-category', '#submission-description'];

const turnstileRenders = (page: Page) =>
  page.evaluate(() => (window as unknown as { turnstileCalls?: { render: unknown[] } }).turnstileCalls?.render.length ?? 0);

test('given the form has just opened, then only the URL can be filled in: the other fields, the anti-spam check and Submit wait for it', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);

  await expect(page.locator('#submission-url')).toBeEnabled();
  for (const field of dependentFields) await expect(page.locator(field)).toBeDisabled();
  await expect(page.locator('#submission-submit')).toBeDisabled();
  await expect(page.locator('#turnstile-widget')).toBeHidden();
  await page.waitForTimeout(500);
  expect(await turnstileRenders(page)).toBe(0);
});

const looksDisabled = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    return Number(style.opacity) <= 0.6 && style.cursor === 'not-allowed';
  });

const labelOpacity = (page: Page, forId: string) =>
  page.locator(`label[for="${forId}"]`).evaluate((element) => Number(getComputedStyle(element).opacity));

test('given the form has just opened, then the disabled fields, their labels and Submit look disabled, and a note says to enter the URL first', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);

  for (const field of [...dependentFields, '#submission-submit']) expect(await looksDisabled(page, field), field).toBe(true);
  for (const id of ['submission-name', 'submission-category', 'submission-description']) expect(await labelOpacity(page, id), id).toBeLessThanOrEqual(0.6);
  expect(await labelOpacity(page, 'submission-url')).toBe(1);
  for (const count of ['#submission-name-count', '#submission-description-count']) {
    expect(await page.locator(count).evaluate((element) => Number(getComputedStyle(element).opacity)), count).toBeLessThanOrEqual(0.6);
  }
  expect(await looksDisabled(page, '#submission-url')).toBe(false);
  await expect(page.locator('#submission-url-note')).toHaveText('Enter the URL first. The other fields fill in from it.');
  await expect(page.locator('#submission-url-note')).toBeVisible();
});

test('given a usable URL has been looked up, then the fields and labels look available and the note is gone', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);

  await page.fill('#submission-url', 'https://example.com/some-tool');
  await expect(page.locator('#submission-description')).toBeEnabled();

  for (const field of dependentFields) expect(await looksDisabled(page, field), field).toBe(false);
  for (const id of ['submission-name', 'submission-category', 'submission-description']) expect(await labelOpacity(page, id), id).toBe(1);
  for (const count of ['#submission-name-count', '#submission-description-count']) {
    expect(await page.locator(count).evaluate((element) => Number(getComputedStyle(element).opacity)), count).toBe(1);
  }
  await expect(page.locator('#submission-url-note')).toBeHidden();
});

test('given a URL that cannot be looked up, when it is typed, then the other fields stay disabled', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);

  await page.fill('#submission-url', 'not a url');
  await page.waitForTimeout(600);

  for (const field of dependentFields) await expect(page.locator(field)).toBeDisabled();
  await expect(page.locator('#turnstile-widget')).toBeHidden();
});

test('given a usable URL, when it has been looked up, then the other fields and the anti-spam check become available', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);

  await page.fill('#submission-url', 'https://example.com/some-tool');

  for (const field of dependentFields) await expect(page.locator(field)).toBeEnabled();
  await expect(page.locator('#turnstile-widget')).toBeVisible();
  await expect.poll(() => turnstileRenders(page)).toBe(1);
});

test('given the fields are available, when the URL is cleared, then they are disabled again and keep what was entered', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);
  await fillForm(page);

  await page.fill('#submission-url', '');

  for (const field of dependentFields) await expect(page.locator(field)).toBeDisabled();
  await expect(page.locator('#submission-submit')).toBeDisabled();
  await expect(page.locator('#submission-category')).toHaveValue(firstCategory);
  await expect(page.locator('#submission-description')).toHaveValue('Verlet rope simulation for UE5.');
});

test('given a GitHub repository URL, when the visitor enters only the URL, then the name and description are filled in from GitHub without leaving the page', async ({
  page,
}) => {
  const api = await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);
  await page.evaluate(() => ((window as unknown as { stayedOnPage: boolean }).stayedOnPage = true));

  await page.fill('#submission-url', 'https://github.com/someone/rope-physics');

  await expect(page.locator('#submission-name')).toHaveValue('Rope-Physics');
  await expect(page.locator('#submission-description')).toHaveValue(ROPE_PREVIEW.description);
  await expect(page.locator('#submission-description-count')).toHaveText(`${ROPE_PREVIEW.description.length} / 300`);
  expect(api.previewed.at(-1)).toBe('https://github.com/someone/rope-physics');
  expect(await page.evaluate(() => (window as unknown as { stayedOnPage?: boolean }).stayedOnPage)).toBe(true);
});

test('given a GitHub repository URL, when its name is filled in, then the visitor cannot edit it but can edit the description', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);
  await page.fill('#submission-url', 'https://github.com/someone/rope-physics');
  await expect(page.locator('#submission-name')).toHaveValue('Rope-Physics');

  await expect(page.locator('#submission-name')).not.toBeEditable();
  await expect(page.locator('#submission-name-note')).toBeVisible();
  await page.locator('#submission-name').press('End');
  await page.keyboard.type('X');
  await expect(page.locator('#submission-name')).toHaveValue('Rope-Physics');
  await page.fill('#submission-description', 'My own words.');
  await expect(page.locator('#submission-description')).toHaveValue('My own words.');
});

test('given GitHub could not be read, when a GitHub repository URL is entered, then the name is the repository from the URL as typed, still locked, and the description is left to write', async ({
  page,
}) => {
  await stubApi(page, { preview: { status: 503, json: { error: 'internal_error' } } });
  await page.goto(`${site.origin}${base}submit/`);

  await page.fill('#submission-url', 'https://github.com/Someone/Rope-Physics.git');

  await expect(page.locator('#submission-name')).toHaveValue('Rope-Physics');
  await expect(page.locator('#submission-name')).not.toBeEditable();
  await expect(page.locator('#submission-description')).toHaveValue('');
});

test('given a URL that is not a GitHub repository, when it is entered, then the visitor types the name, and it is what is posted', async ({ page }) => {
  const api = await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);

  await page.fill('#submission-url', 'https://example.com/tools/rope');
  await turnstileReady(page);
  await expect(page.locator('#submission-name')).toBeEditable();
  await expect(page.locator('#submission-name-note')).toBeHidden();
  await page.fill('#submission-name', 'Rope Tools');
  await page.selectOption('#submission-category', firstCategory);
  await page.fill('#submission-description', 'Rope tools for UE5.');
  await page.click('#submission-submit');

  await expect(page.locator('#submission-form')).toBeHidden();
  expect(api.posted).toEqual([
    { name: 'Rope Tools', url: 'https://example.com/tools/rope', category: firstCategory, description: 'Rope tools for UE5.', turnstileToken: DUMMY_TOKEN },
  ]);
});

test('given a GitHub name was filled in, when the URL changes to one that is not on GitHub, then the locked name is cleared for the visitor to type', async ({
  page,
}) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);
  await page.fill('#submission-url', 'https://github.com/someone/rope-physics');
  await expect(page.locator('#submission-name')).toHaveValue('Rope-Physics');

  await page.fill('#submission-url', 'https://example.com/tools/rope');

  await expect(page.locator('#submission-name')).toBeEditable();
  await expect(page.locator('#submission-name')).toHaveValue('');
  await expect(page.locator('#submission-description')).toHaveValue('');
});

test('given the form, then Submit stays disabled until the name, URL, category, description and Turnstile token are all there', async ({ page }) => {
  let releaseTurnstile = () => {};
  await stubApi(page);
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', async (route) => {
    await new Promise<void>((resolve) => (releaseTurnstile = resolve));
    await route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STUB });
  });
  await page.goto(`${site.origin}${base}submit/`);
  const submit = page.locator('#submission-submit');

  await expect(submit).toBeDisabled();
  await page.fill('#submission-url', 'https://example.com/tools/rope');
  await expect(page.locator('#submission-name')).toBeEditable();
  await expect(submit).toBeDisabled();
  await page.fill('#submission-name', 'Rope Tools');
  await expect(submit).toBeDisabled();
  await page.selectOption('#submission-category', firstCategory);
  await expect(submit).toBeDisabled();
  await page.fill('#submission-description', '   ');
  await expect(submit).toBeDisabled();
  await page.fill('#submission-description', 'Rope tools for UE5.');
  await expect(submit).toBeDisabled();

  releaseTurnstile();

  await expect(submit).toBeEnabled();
  await page.fill('#submission-name', '');
  await expect(submit).toBeDisabled();
});

test('given the description box, when the visitor types or pastes line breaks, then each becomes a single space in the box and in what is posted', async ({
  page,
}) => {
  const api = await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);
  await fillForm(page);
  const description = page.locator('#submission-description');

  expect(await description.evaluate((element) => element.tagName)).toBe('TEXTAREA');
  await description.fill('');
  await description.pressSequentially('Verlet rope');
  await description.press('Enter');
  await description.pressSequentially('simulation');
  await expect(description).toHaveValue('Verlet rope simulation');
  await description.press('End');
  await page.evaluate(() => {
    const box = document.getElementById('submission-description') as HTMLTextAreaElement;
    box.setRangeText('\r\n\r\nfor UE5.', box.value.length, box.value.length, 'end');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(description).toHaveValue('Verlet rope simulation for UE5.');
  await expect(page.locator('#submission-description-count')).toHaveText('31 / 300');

  await page.click('#submission-submit');

  await expect(page.locator('#submission-form')).toBeHidden();
  expect((api.posted[0] as { description: string }).description).toBe('Verlet rope simulation for UE5.');
});

test('given a long description, then the box wraps it over several lines', async ({ page }) => {
  await stubApi(page);
  await page.goto(`${site.origin}${base}submit/`);
  await page.fill('#submission-url', 'https://example.com/some-tool');
  const description = page.locator('#submission-description');
  await expect(description).toBeEnabled();

  await description.fill('word '.repeat(50).trim());

  const { height, lineHeight } = await description.evaluate((element) => ({
    height: element.scrollHeight,
    lineHeight: parseFloat(getComputedStyle(element).lineHeight) || 16,
  }));
  expect(height).toBeGreaterThan(lineHeight * 2.5);
});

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
      name: 'Rope-Physics',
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
