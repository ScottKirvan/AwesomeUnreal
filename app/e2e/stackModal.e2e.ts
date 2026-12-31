import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CommunityStackItem, StackItem } from '../src/lib/communityCollections.js';
import { normalizeSubjectUrl } from '../src/lib/subjectUrl.js';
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

const ME_DID = 'did:plc:stacker1';
const RESOURCE_PAGE = 'resources/fixture-cams-orbitcamerakit-d3a17a/';
const RESOURCE_URL = 'https://github.com/fixture-cams/OrbitCameraKit';

function stack(overrides: Partial<CommunityStackItem> & Pick<CommunityStackItem, 'atUri' | 'name'>): CommunityStackItem {
  return {
    authorDid: ME_DID,
    authorHandle: 'stacker.example.com',
    authorDisplayName: null,
    authorAvatarUrl: null,
    authorGithubLogin: null,
    description: null,
    targetUeVersion: null,
    items: [],
    isPublic: true,
    createdAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

const HOLDING = stack({
  atUri: `at://${ME_DID}/org.awesomeunreal.stack/holding`,
  name: 'Camera Rigs',
  items: [{ subjectUrl: RESOURCE_URL }, { subjectUrl: 'https://github.com/a/b' }],
});
const EMPTY_PUBLIC = stack({ atUri: `at://${ME_DID}/org.awesomeunreal.stack/empty`, name: 'Tooling', items: [] });
const ONE_ITEM_PUBLIC = stack({
  atUri: `at://${ME_DID}/org.awesomeunreal.stack/one`,
  name: 'Weather Picks',
  items: [{ subjectUrl: 'https://github.com/fixture-fx/LegacyWeatherFX' }],
});
const PRIVATE = stack({ atUri: `at://${ME_DID}/org.awesomeunreal.stack/secret`, name: 'Secret Shortlist', isPublic: false });

interface Sent {
  method: string;
  query: string;
  body: unknown;
}

// Stands in for GET/POST/PATCH /api/stacks and GET /api/me as worker/src/stacks/routes.ts and
// worker/src/auth/routes.ts answer them, keeping the stacks it is given as its database.
async function stubApi(
  page: Page,
  options: {
    signedIn?: boolean;
    stacks?: CommunityStackItem[];
    patch?: (body: { atUri: string; items: StackItem[] }) => { status: number; json: unknown } | undefined;
    post?: (body: { name: string; isPublic?: boolean; items: StackItem[] }) => { status: number; json: unknown } | undefined;
  } = {},
) {
  const db = (options.stacks ?? []).map((s) => structuredClone(s));
  const sent: Sent[] = [];
  await page.route(
    (url) => url.origin === site.origin && (url.pathname === '/api/me' || url.pathname === '/api/stacks'),
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/me') {
        await route.fulfill({
          json:
            options.signedIn === false
              ? { authenticated: false, user: null }
              : {
                  authenticated: true,
                  user: {
                    did: ME_DID,
                    handle: 'stacker.example.com',
                    pdsUrl: 'https://pds.example.com',
                    githubLink: null,
                    roles: [],
                    opsScopes: [],
                  },
                },
        });
        return;
      }
      const body = request.postData() ? JSON.parse(request.postData()!) : null;
      sent.push({ method: request.method(), query: url.search, body });
      if (request.method() === 'GET') {
        const authorDid = url.searchParams.get('authorDid');
        const includePrivate = url.searchParams.get('includePrivate') === '1';
        const stacks = db.filter((s) => s.authorDid === authorDid && (s.isPublic || (includePrivate && options.signedIn !== false)));
        await route.fulfill({ json: { ok: true, stacks } });
        return;
      }
      if (request.method() === 'PATCH') {
        const override = options.patch?.(body);
        if (override) {
          await route.fulfill(override);
          return;
        }
        const target = db.find((s) => s.atUri === body.atUri)!;
        target.items = (body.items as StackItem[]).map((i) => ({ subjectUrl: normalizeSubjectUrl(i.subjectUrl) }));
        await route.fulfill({ json: { ok: true, atUri: target.atUri, isPublic: target.isPublic, items: target.items } });
        return;
      }
      if (request.method() === 'POST') {
        const override = options.post?.(body);
        if (override) {
          await route.fulfill(override);
          return;
        }
        const created = stack({
          atUri: `at://${ME_DID}/org.awesomeunreal.stack/new${db.length}`,
          name: body.name,
          isPublic: body.isPublic ?? true,
          items: (body.items as StackItem[]).map((i) => ({ subjectUrl: normalizeSubjectUrl(i.subjectUrl) })),
          createdAt: '2026-12-31T12:00:00.000Z',
        });
        db.unshift(created);
        const { authorHandle: _h, authorDisplayName: _d, authorAvatarUrl: _a, authorGithubLogin: _g, ...record } = created;
        await route.fulfill({ status: 201, json: { ok: true, atUri: created.atUri, stack: record } });
        return;
      }
      await route.fulfill({ status: 405, json: { error: 'method_not_allowed' } });
    },
  );
  return { sent, db };
}

const dialog = (page: Page) => page.getByRole('dialog', { name: /to stacks$/ });
const row = (page: Page, name: string) => dialog(page).locator('.stack-modal-row', { hasText: name });
const status = (page: Page) => dialog(page).getByRole('status');
const addButton = (page: Page) => dialog(page).getByRole('button', { name: 'Add', exact: true });

async function openModal(page: Page) {
  await page.goto(`${site.origin}${base}${RESOURCE_PAGE}`);
  await page.getByRole('button', { name: '+ Add to Stack' }).click();
  await expect(dialog(page)).toBeVisible();
}

test('given a signed-out visitor, when they open Add to Stack, then it asks them to sign in and Add stays disabled', async ({ page }) => {
  const { sent } = await stubApi(page, { signedIn: false });
  await openModal(page);

  await expect(dialog(page).getByRole('heading')).toHaveText("Add 'OrbitCameraKit' to stacks");
  await expect(status(page)).toHaveText('Sign in with ATProto to add items to your stacks.');
  await expect(dialog(page)).toContainText('No stacks yet');
  await expect(addButton(page)).toBeDisabled();
  expect(sent).toEqual([]);
});

test('given a member with stacks, when they open Add to Stack, then their public stacks are listed and those already holding the resource are checked', async ({ page }) => {
  const { sent } = await stubApi(page, { stacks: [HOLDING, EMPTY_PUBLIC, ONE_ITEM_PUBLIC, PRIVATE] });
  await openModal(page);

  await expect(dialog(page).locator('.stack-modal-row')).toHaveCount(3);
  await expect(row(page, 'Camera Rigs')).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, 'Camera Rigs')).toContainText('2 items');
  await expect(row(page, 'Weather Picks')).toHaveAttribute('aria-pressed', 'false');
  await expect(row(page, 'Weather Picks')).toContainText('1 item');
  await expect(row(page, 'Tooling')).toContainText('0 items');
  await expect(row(page, 'Secret Shortlist')).toHaveCount(0);
  await expect(status(page)).toHaveText('');
  await expect(addButton(page)).toBeEnabled();
  expect(sent).toEqual([{ method: 'GET', query: `?authorDid=${encodeURIComponent(ME_DID)}&includePrivate=1`, body: null }]);
});

test('given a member with stacks, when they switch to Private and search, then the list follows the tab and the filter', async ({ page }) => {
  await stubApi(page, { stacks: [HOLDING, EMPTY_PUBLIC, ONE_ITEM_PUBLIC, PRIVATE] });
  await openModal(page);

  await dialog(page).getByRole('tab', { name: 'Private' }).click();
  await expect(dialog(page).locator('.stack-modal-row')).toHaveText([/Secret Shortlist/]);

  await dialog(page).getByRole('tab', { name: 'Public' }).click();
  await dialog(page).getByRole('searchbox', { name: 'Filter your stacks' }).fill('  WEATHER ');
  await expect(dialog(page).locator('.stack-modal-row')).toHaveText([/Weather Picks/]);

  await dialog(page).getByRole('searchbox', { name: 'Filter your stacks' }).fill('nothing like this');
  await expect(dialog(page).locator('.stack-modal-row')).toHaveCount(0);
  await expect(dialog(page)).toContainText('No matching stacks in this view.');
});

test('given a member checks one stack and unchecks another, when they press Add, then each stack is saved with the resource added or removed and the modal closes', async ({ page }) => {
  const { sent, db } = await stubApi(page, { stacks: [HOLDING, EMPTY_PUBLIC, ONE_ITEM_PUBLIC] });
  await openModal(page);

  await row(page, 'Weather Picks').click();
  await expect(row(page, 'Weather Picks')).toHaveAttribute('aria-pressed', 'true');
  await row(page, 'Camera Rigs').click();
  await expect(row(page, 'Camera Rigs')).toHaveAttribute('aria-pressed', 'false');
  await addButton(page).click();

  await expect(status(page)).toHaveText('Saved!');
  await expect(dialog(page)).toBeHidden();
  expect(sent.filter((s) => s.method === 'PATCH').map((s) => s.body)).toEqual([
    {
      atUri: ONE_ITEM_PUBLIC.atUri,
      items: [{ subjectUrl: 'https://github.com/fixture-fx/LegacyWeatherFX' }, { subjectUrl: RESOURCE_URL }],
    },
    { atUri: HOLDING.atUri, items: [{ subjectUrl: 'https://github.com/a/b' }] },
  ]);
  expect(db.find((s) => s.atUri === EMPTY_PUBLIC.atUri)!.items).toEqual([]);
});

test('given a member changes nothing, when they press Add, then the modal closes without saving', async ({ page }) => {
  const { sent } = await stubApi(page, { stacks: [HOLDING, EMPTY_PUBLIC] });
  await openModal(page);

  await row(page, 'Tooling').click();
  await row(page, 'Tooling').click();
  await addButton(page).click();

  await expect(dialog(page)).toBeHidden();
  expect(sent.map((s) => s.method)).toEqual(['GET']);
});

test('given the server refuses a stack update, when the member presses Add, then the modal stays open with the server message and Add re-enabled', async ({ page }) => {
  await stubApi(page, {
    stacks: [EMPTY_PUBLIC],
    patch: () => ({ status: 403, json: { error: 'forbidden', message: 'Account is not permitted to update stacks' } }),
  });
  await openModal(page);

  await row(page, 'Tooling').click();
  await addButton(page).click();

  await expect(status(page)).toHaveText('Account is not permitted to update stacks');
  await expect(dialog(page)).toBeVisible();
  await expect(addButton(page)).toBeEnabled();
  await expect(row(page, 'Tooling')).toHaveAttribute('aria-pressed', 'true');
});

test('given a member on the Private tab, when they create a new stack, then it is created private with the resource and listed checked', async ({ page }) => {
  const { sent } = await stubApi(page, { stacks: [EMPTY_PUBLIC] });
  await openModal(page);

  await dialog(page).getByRole('tab', { name: 'Private' }).click();
  await dialog(page).getByRole('button', { name: '+ New stack…' }).click();
  const nameInput = dialog(page).getByPlaceholder('New stack name');
  await expect(nameInput).toBeFocused();
  await nameInput.fill('  Late Night Ideas  ');
  await dialog(page).getByRole('button', { name: 'Create & Add' }).click();

  await expect(status(page)).toHaveText('Added to "Late Night Ideas".');
  await expect(nameInput).toBeHidden();
  await expect(row(page, 'Late Night Ideas')).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, 'Late Night Ideas')).toContainText('1 item');
  expect(sent.find((s) => s.method === 'POST')?.body).toEqual({
    name: 'Late Night Ideas',
    isPublic: false,
    items: [{ subjectUrl: RESOURCE_URL }],
  });

  await addButton(page).click();
  await expect(dialog(page)).toBeHidden();
  expect(sent.filter((s) => s.method === 'PATCH')).toEqual([]);
});

test('given the server refuses a new stack, when the member creates one, then the first validation issue is shown and the name is kept', async ({ page }) => {
  await stubApi(page, {
    stacks: [],
    post: () => ({
      status: 400,
      json: { error: 'validation_error', issues: [{ path: 'name', message: 'name must be at most 100 characters' }] },
    }),
  });
  await openModal(page);

  await dialog(page).getByRole('button', { name: '+ New stack…' }).click();
  await dialog(page).getByPlaceholder('New stack name').fill('Too long');
  await dialog(page).getByRole('button', { name: 'Create & Add' }).click();

  await expect(status(page)).toHaveText('name must be at most 100 characters');
  await expect(dialog(page).getByPlaceholder('New stack name')).toHaveValue('Too long');
  await expect(dialog(page).getByRole('button', { name: 'Create & Add' })).toBeEnabled();
});

test('given a blank new stack name, when the member presses Create & Add, then nothing is created', async ({ page }) => {
  const { sent } = await stubApi(page, { stacks: [] });
  await openModal(page);

  await dialog(page).getByRole('button', { name: '+ New stack…' }).click();
  await dialog(page).getByPlaceholder('New stack name').fill('   ');
  await dialog(page).getByRole('button', { name: 'Create & Add' }).click();

  await expect(dialog(page)).toBeVisible();
  await expect(status(page)).toHaveText('');
  expect(sent.map((s) => s.method)).toEqual(['GET']);
});

test('given a signed-out visitor, when they try to create a stack anyway, then the server refusal is shown', async ({ page }) => {
  const { sent } = await stubApi(page, {
    signedIn: false,
    post: () => ({ status: 401, json: { error: 'unauthenticated', message: 'Authentication required' } }),
  });
  await openModal(page);

  await dialog(page).getByRole('button', { name: '+ New stack…' }).click();
  await dialog(page).getByPlaceholder('New stack name').fill('Mine');
  await dialog(page).getByRole('button', { name: 'Create & Add' }).click();

  await expect(status(page)).toHaveText('Authentication required');
  expect(sent.map((s) => s.method)).toEqual(['POST']);
});

test('given the modal is open, when the member presses Close or clicks the backdrop, then it closes', async ({ page }) => {
  await stubApi(page, { stacks: [EMPTY_PUBLIC] });
  await openModal(page);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(dialog(page)).toBeHidden();

  await page.getByRole('button', { name: '+ Add to Stack' }).click();
  await expect(dialog(page)).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog(page)).toBeHidden();
});

test('given the modal was used for one resource, when it is reopened, then the new-stack row and search are reset', async ({ page }) => {
  await stubApi(page, { stacks: [EMPTY_PUBLIC, ONE_ITEM_PUBLIC] });
  await openModal(page);
  await dialog(page).getByRole('button', { name: '+ New stack…' }).click();
  await dialog(page).getByPlaceholder('New stack name').fill('Draft');
  await dialog(page).getByRole('searchbox', { name: 'Filter your stacks' }).fill('weather');
  await dialog(page).getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: '+ Add to Stack' }).click();
  await expect(dialog(page).getByPlaceholder('New stack name')).toBeHidden();
  await expect(dialog(page).getByPlaceholder('New stack name')).toHaveValue('');
  await expect(dialog(page).getByRole('searchbox', { name: 'Filter your stacks' })).toHaveValue('');
  await expect(dialog(page).locator('.stack-modal-row')).toHaveCount(2);
});
